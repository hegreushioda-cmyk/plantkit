// Shared by the static site and Node. Topic unread tracking, 7-day digest grouping, and safe Markdown export.
(()=>{
'use strict';

const STORAGE_KEY='plantkit:topics:read:v1';
const SCHEMA_VERSION=1;
const MAX_IDS_PER_AREA=500;
const MAX_ID_LENGTH=200;
const MAX_STORAGE_BYTES=64*1024;
const MAX_RAW_CHARS=128*1024;

const D=()=>{
  const api=globalThis.PlantDiscovery;
  if(!api)throw new Error('PlantDiscovery is required before PlantTopics');
  return api;
};

const isValidArea=(area,count=D().areas.length)=>Number.isInteger(area)&&area>=0&&area<count;

const isSafeId=id=>typeof id==='string'&&id.length>0&&id.length<=MAX_ID_LENGTH&&!/[\s\u0000-\u001f\u007f]/.test(id);

function rowId(row){
  if(!row||typeof row!=='object')return '';
  const d=D();
  const hasKey=!!(d.doi(row.doi)||row.pmid||(row.source&&row.id));
  if(!hasKey)return '';
  const id=d.identity(row);
  return isSafeId(id)?id:'';
}

function resolveEnd(end){
  const d=D();
  if(end===undefined||end===null||end==='')return d.dateKey();
  return d.iso(String(end).trim());
}

function updatedIso(row){
  const d=D();
  return d.iso(d.dateOf(row,'updated'));
}

function isUnpublishedPdb(row,flags){
  const d=D();
  const f=Array.isArray(flags)?flags:[];
  if(row.source==='PDB'&&(row.tbp||f.includes('待发表')))return true;
  if(row.tbp&&!d.validDoi(row.doi))return true;
  return false;
}

function cleanPlain(value){
  const d=D();
  const safe=String(value??'').replace(/&#(\d{1,6});/g,(m,n)=>{
    const cp=Number(n);
    return cp>=0&&cp<=0x10ffff?m:'';
  });
  return d.plain(safe)
    .replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]+/g,' ')
    .replace(/\s+/g,' ')
    .trim();
}

function escapeMd(value){
  return cleanPlain(value)
    .replace(/\\/g,'\\\\')
    .replace(/</g,'&lt;')
    .replace(/>/g,'&gt;')
    .replace(/([`*_[\]()~|#])/g,'\\$1');
}

function sanitizeUrlHref(href){
  return String(href||'')
    .replace(/\(/g,'%28')
    .replace(/\)/g,'%29')
    .replace(/\[/g,'%5B')
    .replace(/\]/g,'%5D')
    .replace(/</g,'%3C')
    .replace(/>/g,'%3E')
    .replace(/'/g,'%27')
    .replace(/\s+/g,'%20');
}

function safeHttpsUrl(raw){
  if(typeof raw!=='string')return '';
  const trimmed=raw.trim();
  if(!trimmed||/[\s\u0000-\u001f\u007f]/.test(trimmed))return '';
  try{
    const parsed=new URL(trimmed);
    if(parsed.protocol!=='https:'||parsed.username||parsed.password)return '';
    const encoded=sanitizeUrlHref(parsed.href);
    if(!encoded||/[<>"'\\`]/.test(encoded))return '';
    return encoded;
  }catch{
    return '';
  }
}

function doiUrl(cleanDoi){
  if(!cleanDoi||/[\s\u0000-\u001f\u007f]/.test(cleanDoi))return '';
  return safeHttpsUrl('https://doi.org/'+cleanDoi);
}

function normalizeEvidence(matches){
  if(!Array.isArray(matches)||!matches.length)return [];
  const filtered=[];
  for(const m of matches){
    if(!m||typeof m!=='object')continue;
    const where=m.where;
    if(where!=='题名'&&where!=='摘要')continue;
    const term=cleanPlain(m.term);
    if(!term)continue;
    filtered.push({term,where});
  }
  filtered.sort((a,b)=>Number(b.where==='题名')-Number(a.where==='题名'));
  const seen=new Set();
  const out=[];
  for(const item of filtered){
    const key=item.term.toLowerCase();
    if(seen.has(key))continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

function week(rows,end){
  const d=D();
  const areaCount=d.areas.length;
  const buckets=Array.from({length:areaCount},()=>new Map());
  const empty=()=>buckets.map((_,area)=>({area,items:[]}));
  const endKey=resolveEnd(end);
  if(!endKey||!Array.isArray(rows)||!rows.length)return empty();

  const range={from:d.shift(endKey,-6),to:endKey};
  const nowMs=d.ordinal(endKey);

  for(const row of rows){
    if(!row||typeof row!=='object')continue;
    const date=updatedIso(row);
    if(!date||!d.ageMatch(row,'updated',range,nowMs))continue;

    const assessed=d.assess(row);
    if(assessed.caution)continue;
    if(isUnpublishedPdb(row,assessed.flags))continue;

    const id=d.identity(row);
    const sigList=Array.isArray(assessed.groups)?assessed.groups:[];
    const matchesByArea=new Map();
    const matchedAreas=new Map();

    for(const s of sigList){
      if(!s||!isValidArea(s.area,areaCount))continue;
      const area=s.area;
      if(Array.isArray(s.matches)){
        const prev=matchesByArea.get(area)||[];
        matchesByArea.set(area,prev.concat(s.matches));
      }
      const level=Number(s.level)||0;
      if(level>=2){
        const prevLevel=matchedAreas.get(area)||0;
        if(level>prevLevel)matchedAreas.set(area,level);
      }
    }

    if((assessed.known||assessed.level>=2)&&isValidArea(assessed.area,areaCount)){
      const prevLevel=matchedAreas.get(assessed.area)||0;
      if(assessed.level>prevLevel)matchedAreas.set(assessed.area,assessed.level);
    }

    for(const [area,level] of matchedAreas){
      const evidence=normalizeEvidence(matchesByArea.get(area)||[]);
      const candidate={row,level,evidence,date,id};
      const map=buckets[area];
      const existing=map.get(id);
      if(!existing||
        candidate.level>existing.level||
        (candidate.level===existing.level&&candidate.date.localeCompare(existing.date)>0)||
        (candidate.level===existing.level&&candidate.date===existing.date&&candidate.evidence.length>existing.evidence.length)){
        map.set(id,candidate);
      }
    }
  }

  return buckets.map((map,area)=>({
    area,
    items:[...map.values()]
      .sort((a,b)=>b.level-a.level||b.date.localeCompare(a.date)||a.id.localeCompare(b.id))
      .map(({row,level,evidence})=>({row,level,evidence}))
  }));
}

function safeLocalStorage(){
  try{
    return globalThis.localStorage||null;
  }catch{
    return null;
  }
}

function byteSize(str){
  try{
    return new TextEncoder().encode(str).length;
  }catch{
    return str.length*3;
  }
}

function createTracker(storage=safeLocalStorage()){
  const d=D();
  const areaCount=d.areas.length;
  const sets=Array.from({length:areaCount},()=>new Set());

  function trimSet(set){
    while(set.size>MAX_IDS_PER_AREA){
      set.delete(set.values().next().value);
    }
  }

  function serialize(){
    const areas={};
    for(let i=0;i<areaCount;i++){
      trimSet(sets[i]);
      areas[String(i)]=[...sets[i]];
    }
    let payload=JSON.stringify({version:SCHEMA_VERSION,areas});
    while(byteSize(payload)>MAX_STORAGE_BYTES){
      let target=-1,maxLen=0;
      for(let i=0;i<areaCount;i++){
        if(sets[i].size>maxLen){
          maxLen=sets[i].size;
          target=i;
        }
      }
      if(target<0||maxLen===0)break;
      const oldest=sets[target].values().next().value;
      sets[target].delete(oldest);
      areas[String(target)]=[...sets[target]];
      payload=JSON.stringify({version:SCHEMA_VERSION,areas});
    }
    return payload;
  }

  function load(){
    if(!storage||typeof storage.getItem!=='function')return;
    let raw;
    try{
      raw=storage.getItem(STORAGE_KEY);
    }catch{
      return;
    }
    if(typeof raw!=='string'||!raw||raw.length>MAX_RAW_CHARS)return;
    let parsed;
    try{
      parsed=JSON.parse(raw);
    }catch{
      return;
    }
    if(!parsed||typeof parsed!=='object'||Array.isArray(parsed)||parsed.version!==SCHEMA_VERSION)return;
    if(!parsed.areas||typeof parsed.areas!=='object'||Array.isArray(parsed.areas))return;
    for(let i=0;i<areaCount;i++){
      const list=parsed.areas[String(i)];
      if(!Array.isArray(list))continue;
      const set=sets[i];
      for(const item of list){
        if(!isSafeId(item))continue;
        set.delete(item);
        set.add(item);
      }
      trimSet(set);
    }
  }

  function save(){
    if(!storage||typeof storage.setItem!=='function')return;
    try{
      const payload=serialize();
      storage.setItem(STORAGE_KEY,payload);
    }catch{
      // Disabled or full storage falls back to in-memory tracking.
    }
  }

  load();

  function isRead(area,row){
    if(!isValidArea(area,areaCount))return false;
    const id=rowId(row);
    if(!id)return false;
    return sets[area].has(id);
  }

  function markRead(area,row){
    if(!isValidArea(area,areaCount))return;
    const id=rowId(row);
    if(!id)return;
    const set=sets[area];
    set.delete(id);
    set.add(id);
    trimSet(set);
    save();
  }

  function markAll(area,rows){
    if(!isValidArea(area,areaCount)||!Array.isArray(rows)||!rows.length)return;
    const set=sets[area];
    let changed=false;
    for(const row of rows){
      const id=rowId(row);
      if(!id)continue;
      set.delete(id);
      set.add(id);
      changed=true;
    }
    if(!changed)return;
    trimSet(set);
    save();
  }

  return {isRead,markRead,markAll};
}

const RAW_SOURCE_LABELS={
  MED:'PubMed',
  PPR:'预印本',
  OA:'OpenAlex',
  PDB:'RCSB PDB',
  CROSSREF:'Crossref'
};

function sourceText(row){
  const d=D();
  const journal=cleanPlain(row?.journalTitle||'');
  if(journal)return escapeMd(journal);
  if(Array.isArray(row?.sources)){
    const names=d.unique(row.sources.map(s=>d.sourceNames[s]).filter(Boolean));
    if(names.length)return escapeMd(names.join(' / '));
  }
  const fallback=row?.source&&RAW_SOURCE_LABELS[row.source];
  return fallback?escapeMd(fallback):'';
}

function linkInfo(row){
  const d=D();
  const cleanDoi=d.validDoi(row?.doi);
  if(cleanDoi){
    const url=doiUrl(cleanDoi);
    if(url)return {label:'DOI '+escapeMd(cleanDoi),url};
  }
  const pmid=String(row?.pmid||'').trim();
  if(/^\d{4,10}$/.test(pmid)){
    return {label:'PubMed '+pmid,url:'https://pubmed.ncbi.nlm.nih.gov/'+pmid+'/'};
  }
  const pmcid=String(row?.pmcid||'').trim().toUpperCase();
  if(/^PMC\d{4,12}$/.test(pmcid)){
    return {label:pmcid,url:'https://pmc.ncbi.nlm.nih.gov/articles/'+pmcid+'/'};
  }
  const pdbId=d.normPdbId(row?.pdbEntries?.[0]?.pdbId)||(row?.source==='PDB'?d.normPdbId(row?.id):'');
  if(pdbId){
    return {label:'PDB '+pdbId,url:'https://www.rcsb.org/structure/'+pdbId};
  }
  const oaUrl=safeHttpsUrl(row?.oaUrl);
  if(oaUrl){
    return {label:'开放获取来源',url:oaUrl};
  }
  return null;
}

function formatLinkLine(row){
  const src=sourceText(row);
  const link=linkInfo(row);
  if(src&&link)return `${src} · [${link.label}](${link.url})`;
  if(link)return `[${link.label}](${link.url})`;
  if(src)return `${src} · 未提供有效 DOI 或安全链接`;
  return '未提供有效 DOI 或安全链接';
}

function markdown(groups,end){
  const d=D();
  const areaCount=d.areas.length;
  const endKey=resolveEnd(end);
  const windowLabel=endKey?`${d.shift(endKey,-6)} 至 ${endKey}（北京时间，近 7 天，按更新/发表日期口径）`:'日期待核';

  const validGroups=[];
  if(Array.isArray(groups)){
    const byArea=new Map();
    for(const g of groups){
      if(!g||!isValidArea(g.area,areaCount))continue;
      const items=Array.isArray(g.items)?g.items.filter(it=>it&&it.row&&typeof it.row==='object'):[];
      if(!byArea.has(g.area))byArea.set(g.area,items.slice());
      else byArea.get(g.area).push(...items);
    }
    for(const area of [...byArea.keys()].sort((a,b)=>a-b)){
      validGroups.push({area,items:byArea.get(area)});
    }
  }

  const totalEntries=validGroups.reduce((sum,g)=>sum+g.items.length,0);
  const idAreas=new Map();
  let anonCount=0;
  for(const g of validGroups){
    for(const item of g.items){
      const id=rowId(item.row);
      if(id){
        if(!idAreas.has(id))idAreas.set(id,new Set());
        idAreas.get(id).add(g.area);
      }else{
        anonCount++;
      }
    }
  }
  const total=idAreas.size+anonCount;
  const hasCrossDup=[...idAreas.values()].some(set=>set.size>1);
  const countLabel=totalEntries>total
    ?(hasCrossDup?`${total} 篇（存在跨专题重复展示，共 ${totalEntries} 条）`:`${total} 篇（含重复条目，共 ${totalEntries} 条）`)
    :`${total} 篇`;
  const lines=[
    '# 植研集 7 天专题周报',
    '',
    `> 时间窗口：${windowLabel} ｜ 已选文献：${countLabel}`,
    ''
  ];

  if(!total){
    if(validGroups.length){
      for(const g of validGroups){
        lines.push(`## ${escapeMd(d.areas[g.area])}`);
        lines.push('');
        lines.push('- 本期暂无入选文献。');
        lines.push('');
      }
    }else{
      lines.push('本期暂无入选文献。');
      lines.push('');
    }
    return lines.join('\n');
  }

  for(const g of validGroups){
    lines.push(`## ${escapeMd(d.areas[g.area])}（${g.items.length} 篇）`);
    lines.push('');
    if(!g.items.length){
      lines.push('- 本期暂无入选文献。');
      lines.push('');
      continue;
    }
    g.items.forEach((item,idx)=>{
      const row=item.row;
      const rawTitle=escapeMd(row.title);
      const title=rawTitle||'无标题';
      const date=updatedIso(row)||'日期待核';
      const level=Number(item.level)||0;
      const levelLabel=level===3?'高相关':level===2?'相关':level===1?'相邻':'';
      const meta=levelLabel?`${date} · ${levelLabel}`:date;
      const evidence=normalizeEvidence(item.evidence);
      const evText=evidence.length?evidence.map(e=>`${escapeMd(e.term)}（${e.where}）`).join('、'):'暂无命中的题名/摘要证据';

      lines.push(`### ${idx+1}. ${title}`);
      lines.push(`- **日期**：${meta}`);
      lines.push(`- **DOI / 来源**：${formatLinkLine(row)}`);
      lines.push(`- **命中证据**：${evText}`);
      lines.push('');
    });
  }

  return lines.join('\n');
}

globalThis.PlantTopics={STORAGE_KEY,week,createTracker,markdown};
})();
