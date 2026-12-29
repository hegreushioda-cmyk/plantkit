// Shared by the static site and Node. Strictly local user profile; zero external dependencies.
(()=>{
'use strict';

const STORAGE_KEY='plantkit:profile:v1';
const SCHEMA_VERSION=1;
const FEEDBACK_STATES=new Set(['like','dismiss','later','done']);

// Exclude structural biology / bioinformatics software & force-field papers from co-citation / related_works noise.
const SOFTWARE_REF_RE=/\b(?:alphafold|alphafold2|alphafold3|colabfold|coot|phenix|molprobity|charmm\d*m?|hkl[- ]?2000|tip3p|amber\d*|gromacs|namd|pymol|chimerax|ucsf chimera|relion|cryosparc|phaser|ccp4|refmac|buster|rosetta|autodock|vina|clustal[wo]?|mafft|muscle|iq-?tree|raxml|mega\s*(?:\d+|x)|blast[pnx]?|blast\+|bowtie\d*|bwa|hisat2?|deseq2?|edger|seurat|imagej|fiji|biopython|scikit-learn|tensorflow|pytorch|cytoscape|igraph|trimmomatic|fastqc|samtools|bcftools|gatk|star:\s*ultrafast|xtb|orca|gaussian\s*\d+)\b/i;

// Extra domain-generic stopwords (O(1) Set lookup) so similarity & reranking focus on discriminating biology terms.
const EXTRA_STOP_SET=new Set('cell cells cellular gene genes genetic genome genomic expression expressed pathway pathways signal signals signaling signalling system systems function functional functions process processes level levels effect effects change changes control controls factor factors family families domain domains region regions site sites group groups type types model models data method methods approach approaches showed shown shows suggest suggests reveal reveals revealed report reports reported describe described demonstrate demonstrates demonstrated indicate indicates indicated play plays played required essential critical key major specific particular various multiple several distinct novel potential further while during after before across within without among along toward towards well high higher low lower increase increased increases decrease decreased decreases promote promotes inhibit inhibits regulate regulates regulated mediated mediates associated linked dependent independent induced induces present presents including include includes remains remain unknown unclear understanding insights insight basis evidence findings finding studies work paper article review chapter protocol protocols assay assays here thus therefore however moreover additionally collectively together overall finally first second third respectively compared relative similar different total number single large small early late long short both either neither each every all many most some any other others such only even still just very highly strongly significantly likely possible able whether when where what who whose whom into onto upon about above below over via per etc fig figure table ref refs abstract background conclusion conclusions introduction discussion materials supplemental supplementary using used use uses make makes made form forms formed line lines leaf leaves root roots seed seeds stem shoot tissue tissues organ organs growth stress tolerance resistance yield crop crops species strain strains mutant mutants wild wild-type arabidopsis thaliana oryza sativa glycine max medicago truncatula lotus japonicus nicotiana benthamiana rice soybean wheat maize plant plants time year years stage stages state states condition conditions rate rates size mass content amount target targets complex complexes member members network networks response responses feature features pattern patterns profile profiles screen screens global local direct indirect positive negative primary secondary recent current previous known common diverse broad wide full part parts step steps way ways case cases order series range set sets pair pairs core end top box bar day days hour hours min week weeks month months value values score scores index test tests sample samples trial trials field fields water light heat cold salt drought soil life host hosts microbe microbes microbial bacteria bacterial fungal fungi human mouse mice animal animals the and for are from this that which with our using study between these was its were has have through show found not can results new their role molecular protein development regulation activity analysis involved but may under more also provide research important based here different how mechanism been could two such than both identified'.split(' '));
const isExtraStop=w=>EXTRA_STOP_SET.has(w);

const D=()=>{
  const api=globalThis.PlantDiscovery;
  if(!api)throw new Error('PlantDiscovery is required before PlantPersonal');
  return api;
};

const uniq=xs=>[...new Set((xs||[]).filter(Boolean))];
const round2=n=>Math.round((Number(n)||0)*100)/100;
const round4=n=>Math.round((Number(n)||0)*10000)/10000;
const stripBom=s=>String(s||'').replace(/^\uFEFF/,'');
const cleanSpace=s=>String(s||'').replace(/\s+/g,' ').trim();
const isSymbolLike=t=>/^[a-z]{2,}\d+[a-z0-9-]*$/i.test(t)||/^[A-Z]{2,}[A-Z0-9-]*$/.test(t);

function cleanIsoDate(raw){
  const s=String(raw||'').trim();
  const m=s.match(/(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})/);
  if(!m)return '';
  const cand=`${m[1]}-${m[2].padStart(2,'0')}-${m[3].padStart(2,'0')}`;
  return D().iso(cand)||'';
}

function extractYear(raw){
  const m=String(raw||'').match(/\b(19|20)\d{2}\b/);
  return m?m[0]:'';
}

function extractPmidFromUrl(url){
  const m=String(url||'').match(/pubmed\.ncbi\.nlm\.nih\.gov\/(\d{4,10})|ncbi\.nlm\.nih\.gov\/pubmed\/(\d{4,10})/i);
  return m?(m[1]||m[2]):'';
}

function extractPmcid(text){
  const m=String(text||'').match(/\b(PMC\d{4,12})\b/i);
  return m?m[1].toUpperCase():'';
}

function makeSeedId(seed){
  const d=D();
  const dv=d.validDoi(seed.doi);
  if(dv)return 'doi:'+dv;
  if(seed.pmid&&/^\d{4,10}$/.test(String(seed.pmid)))return 'pmid:'+seed.pmid;
  if(seed.pmcid&&/^PMC\d{4,12}$/i.test(String(seed.pmcid)))return 'pmc:'+String(seed.pmcid).toUpperCase();
  const tk=d.titleKey(seed.title||'');
  if(tk)return 'title:'+tk.slice(0,80);
  return 'seed:'+Math.random().toString(36).slice(2,10);
}

function fastTokens(text){
  const matches=String(text||'').toLowerCase().match(/[a-z][a-z0-9-]{2,}/g);
  if(!matches)return [];
  const out=[];
  const seen=new Set();
  for(let i=0;i<matches.length;i++){
    const w=matches[i];
    if(seen.has(w)||isExtraStop(w))continue;
    seen.add(w);
    out.push(w);
  }
  return out;
}

function normalizeSeedTokens(row){
  return fastTokens((row.title||'')+' '+String(row.abstractText||'').slice(0,3000)+(row.keywords?.length?' '+row.keywords.join(' '):''));
}

function extractTitleTokens(title){
  return fastTokens(title||'');
}

function preserveCasingMap(text){
  const map=new Map();
  const raw=String(text||'').match(/[A-Za-z][A-Za-z0-9-]{2,}/g)||[];
  for(const tok of raw){
    const low=tok.toLowerCase();
    const prev=map.get(low);
    // Prefer tokens with uppercase letters (e.g. BAK1, SCOOP, SPINDLY) over all-lowercase.
    const score=s=>/[A-Z]/.test(s)?(/[A-Z0-9]{2,}/.test(s)?3:2):1;
    if(!prev||score(tok)>score(prev))map.set(low,tok);
  }
  return map;
}

function normalizeKeywords(raw){
  const list=Array.isArray(raw)?raw:String(raw||'').split(/[,;；、\n]+/);
  return uniq(list.map(x=>cleanSpace(String(x||'').replace(/[{}]/g,''))).filter(x=>x.length>=2&&x.length<=80)).slice(0,30);
}

function normalizeSeed(raw,origin='manual'){
  const d=D();
  if(!raw||typeof raw!=='object')return null;
  const doi=d.validDoi(raw.doi)||'';
  const pmidMatch=String(raw.pmid||'').match(/^\d{4,10}$/);
  const pmid=pmidMatch?pmidMatch[0]:(extractPmidFromUrl(raw.url)||'');
  const pmcid=extractPmcid(raw.pmcid||raw.url||'');
  const title=d.plain(raw.title||'');
  const abstractText=d.plain(raw.abstractText||raw.abstract||'');
  const authors=Array.isArray(raw.authors)
    ?uniq(raw.authors.map(a=>cleanSpace(typeof a==='string'?a:(a?.fullName||a?.name||''))))
    :uniq(String(raw.authorString||'').split(/\s*;\s*/).flatMap(s=>s.includes(' and ')?s.split(/\s+and\s+/i):[s]).map(cleanSpace));
  const authorString=cleanSpace(raw.authorString||authors.join(', '));
  const journal=d.plain(raw.journal||raw.journalTitle||'');
  const pubYear=extractYear(raw.pubYear||raw.year||raw.date||'');
  const date=cleanIsoDate(raw.date||raw.firstPublicationDate||raw.publishedDate||'')||'';
  const keywords=normalizeKeywords(raw.keywords);
  const url=/^https?:\/\/\S+$/i.test(String(raw.url||'').trim())?String(raw.url).trim():(doi?`https://doi.org/${doi}`:(pmid?`https://pubmed.ncbi.nlm.nih.gov/${pmid}/`:''));
  if(!doi&&!pmid&&!pmcid&&title.length<4)return null;
  const out={
    id:makeSeedId({doi,pmid,pmcid,title}),
    origin:raw.origin||origin,
    title,
    abstractText,
    authors,
    authorString,
    doi,
    pmid,
    pmcid,
    journal,
    pubYear,
    date,
    keywords,
    url,
    tokens:normalizeSeedTokens({title,abstractText,keywords}),
    addedAt:raw.addedAt||new Date().toISOString()
  };
  if(raw.type)out.type=cleanSpace(raw.type);
  if(raw.openalexId)out.openalexId=cleanSpace(raw.openalexId);
  return out;
}

// ---------------------------------------------------------------------------
// 1. Parsers & Importers (RIS, BibTeX, DOI/PMID/URL) + OpenAlex resolution
// ---------------------------------------------------------------------------

function parseRIS(text){
  const lines=stripBom(text).split(/\r?\n/);
  const records=[];
  let current=null;
  let lastTag=null;

  const flush=()=>{
    if(!current)return;
    const tag=(k)=>current[k]||[];
    const title=cleanSpace((tag('TI')[0]||tag('T1')[0]||tag('CT')[0]||''));
    const authors=uniq([...tag('AU'),...tag('A1')].map(cleanSpace));
    const doiRaw=tag('DO')[0]||tag('DI')[0]||'';
    const doi=D().validDoi(doiRaw)||(doiRaw.match(/10\.\d{4,9}\/[^\s<>"',;]+/i)?.[0]?D().validDoi(doiRaw.match(/10\.\d{4,9}\/[^\s<>"',;]+/i)[0]):'');
    const journal=cleanSpace(tag('JO')[0]||tag('JF')[0]||tag('T2')[0]||tag('JA')[0]||tag('J9')[0]||'');
    const pyRaw=tag('PY')[0]||tag('Y1')[0]||tag('DA')[0]||'';
    const pubYear=extractYear(pyRaw);
    const date=cleanIsoDate(tag('DA')[0]||tag('Y1')[0]||tag('PY')[0]||'');
    const abstractText=cleanSpace([...tag('AB'),...tag('N2')].join(' '));
    const keywords=normalizeKeywords(tag('KW'));
    const url=cleanSpace(tag('UR')[0]||tag('L1')[0]||'');
    const anRaw=cleanSpace(tag('AN')[0]||'');
    const pmid=(/^\d{4,10}$/.test(anRaw)?anRaw:'')||extractPmidFromUrl(url)||'';
    const pmcid=extractPmcid(tag('C1').join(' ')+' '+url+' '+anRaw);
    const seed=normalizeSeed({
      origin:'ris',
      type:cleanSpace(tag('TY')[0]||''),
      title,
      authors,
      authorString:authors.join('; '),
      doi,
      pmid,
      pmcid,
      journal,
      pubYear,
      date,
      abstractText,
      keywords,
      url
    },'ris');
    if(seed)records.push(seed);
    current=null;
    lastTag=null;
  };

  for(const rawLine of lines){
    if(!rawLine.trim()){
      continue;
    }
    const m=rawLine.match(/^([A-Z0-9]{2})\s{1,2}-\s?(.*)$/);
    if(m){
      const key=m[1];
      const val=m[2].trim();
      if(key==='ER'){
        flush();
        continue;
      }
      if(key==='TY'){
        if(current)flush();
        current={TY:[val]};
        lastTag='TY';
        continue;
      }
      if(!current)current={};
      (current[key]??=[]).push(val);
      lastTag=key;
    }else if(current&&lastTag){
      // Multi-line continuation of the previous tag (common for AB/N2/TI in Zotero RIS).
      const arr=current[lastTag];
      if(arr&&arr.length){
        const cont=rawLine.trim();
        arr[arr.length-1]=arr[arr.length-1]?`${arr[arr.length-1]} ${cont}`:cont;
      }
    }
  }
  flush();
  return records;
}

const LATEX_ACCENTS={
  "'":{a:'á',e:'é',i:'í',o:'ó',u:'ú',y:'ý',A:'Á',E:'É',I:'Í',O:'Ó',U:'Ú',Y:'Ý',c:'ć',n:'ń',s:'ś',z:'ź'},
  '`':{a:'à',e:'è',i:'ì',o:'ò',u:'ù',A:'À',E:'È',I:'Ì',O:'Ò',U:'Ù'},
  '"':{a:'ä',e:'ë',i:'ï',o:'ö',u:'ü',y:'ÿ',A:'Ä',E:'Ë',I:'Ï',O:'Ö',U:'Ü'},
  '^':{a:'â',e:'ê',i:'î',o:'ô',u:'û',A:'Â',E:'Ê',I:'Î',O:'Ô',U:'Û'},
  '~':{a:'ã',n:'ñ',o:'õ',A:'Ã',N:'Ñ',O:'Õ'},
  c:{c:'ç',C:'Ç'}
};

function decodeLatex(raw){
  let s=String(raw||'');
  // Decode accented letters: \'e, {\'e}, \"{o}, \c{c}
  s=s.replace(/\{\\([`'"^~c])\{?([A-Za-z])\}?\}/g,(_,cmd,ch)=>LATEX_ACCENTS[cmd]?.[ch]||ch);
  s=s.replace(/\\([`'"^~c])\{([A-Za-z])\}/g,(_,cmd,ch)=>LATEX_ACCENTS[cmd]?.[ch]||ch);
  s=s.replace(/\\([`'"^~])([A-Za-z])/g,(_,cmd,ch)=>LATEX_ACCENTS[cmd]?.[ch]||ch);
  // Common formatting commands: unwrap content
  s=s.replace(/\\(?:textit|textbf|emph|textrm|textsf|texttt|textsuperscript|textsubscript|sc|rm|it|bf|em)\s*\{([^{}]*)\}/g,'$1');
  // Repeat once for shallow nesting like \textbf{\textit{X}}
  s=s.replace(/\\(?:textit|textbf|emph|textrm|textsf|texttt|textsuperscript|textsubscript)\s*\{([^{}]*)\}/g,'$1');
  // Common escaped symbols & dashes
  s=s.replace(/\\&/g,'&').replace(/\\%/g,'%').replace(/\\_/g,'_').replace(/\\#/g,'#').replace(/\\\$/g,'$');
  s=s.replace(/\\textendash\s*/g,'–').replace(/\\textemdash\s*/g,'—');
  s=s.replace(/\\alpha\b/g,'α').replace(/\\beta\b/g,'β').replace(/\\gamma\b/g,'γ').replace(/\\delta\b/g,'δ').replace(/\\mu\b/g,'μ');
  s=s.replace(/---/g,'—').replace(/--/g,'–');
  // Remove non-escaped grouping braces & inline math dollar signs
  s=s.replace(/[{}]/g,'').replace(/\$/g,'');
  return cleanSpace(s);
}

function splitBibAuthors(raw){
  const s=String(raw||'');
  const parts=[];
  let depth=0,start=0;
  for(let i=0;i<s.length;i++){
    const ch=s[i];
    if(ch==='{'&&s[i-1]!=='\\')depth++;
    else if(ch==='}'&&s[i-1]!=='\\'&&depth>0)depth--;
    else if(depth===0){
      const slice=s.slice(i);
      const m=slice.match(/^\s+and\s+/i);
      if(m&&i>start){
        parts.push(s.slice(start,i));
        i+=m[0].length-1;
        start=i+1;
      }
    }
  }
  parts.push(s.slice(start));
  return uniq(parts.map(p=>{
    const cleaned=decodeLatex(p);
    if(!cleaned)return '';
    // Keep "Last, First" normalized cleanly as "First Last" or keep as is
    const comma=cleaned.match(/^([^,]+),\s*(.+)$/);
    if(comma)return cleanSpace(`${comma[2]} ${comma[1]}`);
    return cleaned;
  }));
}

function readBalancedBraces(src,pos){
  // src[pos] === '{'
  let depth=1,i=pos+1;
  while(i<src.length&&depth>0){
    const ch=src[i];
    if(ch==='\\'){i+=2;continue;}
    if(ch==='{')depth++;
    else if(ch==='}')depth--;
    i++;
  }
  return {value:src.slice(pos+1,depth===0?i-1:i),next:i};
}

function readQuotedValue(src,pos){
  // src[pos] === '"'
  let i=pos+1,depth=0;
  while(i<src.length){
    const ch=src[i];
    if(ch==='\\'){i+=2;continue;}
    if(ch==='{')depth++;
    else if(ch==='}'&&depth>0)depth--;
    else if(ch==='"'&&depth===0){
      return {value:src.slice(pos+1,i),next:i+1};
    }
    i++;
  }
  return {value:src.slice(pos+1),next:i};
}

function parseBibValue(src,pos,strings){
  const parts=[];
  let i=pos;
  while(i<src.length){
    while(i<src.length&&/\s/.test(src[i]))i++;
    if(src[i]==='{'){
      const res=readBalancedBraces(src,i);
      parts.push(res.value);
      i=res.next;
    }else if(src[i]==='"'){
      const res=readQuotedValue(src,i);
      parts.push(res.value);
      i=res.next;
    }else{
      const start=i;
      while(i<src.length&&!/[,\s#})]/.test(src[i]))i++;
      const bare=src.slice(start,i).trim();
      if(bare){
        parts.push(strings.get(bare.toLowerCase())??bare);
      }
    }
    while(i<src.length&&/\s/.test(src[i]))i++;
    if(src[i]==='#'){i++;continue;}
    break;
  }
  return {value:parts.join(''),next:i};
}

function parseBibTeX(text){
  const src=stripBom(text);
  const strings=new Map();
  const records=[];
  let i=0;

  while(i<src.length){
    const at=src.indexOf('@',i);
    if(at===-1)break;
    i=at+1;
    const typeMatch=src.slice(i).match(/^([A-Za-z][A-Za-z0-9_-]*)\s*([{(])/);
    if(!typeMatch)continue;
    const entryType=typeMatch[1].toLowerCase();
    const opener=typeMatch[2];
    const closer=opener==='{'?'}':')';
    i+=typeMatch[0].length-1;
    // Read full entry body with balanced braces/parens
    let body='';
    if(opener==='{'){
      const res=readBalancedBraces(src,i);
      body=res.value;
      i=res.next;
    }else{
      let depth=1,j=i+1;
      while(j<src.length&&depth>0){
        if(src[j]==='\\'){j+=2;continue;}
        if(src[j]==='(')depth++;
        else if(src[j]===')')depth--;
        j++;
      }
      body=src.slice(i+1,depth===0?j-1:j);
      i=j;
    }
    if(entryType==='comment'||entryType==='preamble')continue;
    if(entryType==='string'){
      const m=body.match(/^\s*([A-Za-z0-9_:-]+)\s*=\s*/);
      if(m){
        const val=parseBibValue(body,m[0].length,strings);
        strings.set(m[1].toLowerCase(),val.value);
      }
      continue;
    }

    // Parse citation key up to first comma
    let p=0;
    while(p<body.length&&/\s/.test(body[p]))p++;
    const commaPos=body.indexOf(',',p);
    if(commaPos===-1)continue;
    const citeKey=body.slice(p,commaPos).trim();
    p=commaPos+1;

    const fields={};
    while(p<body.length){
      while(p<body.length&&(/[\s,]/.test(body[p])))p++;
      if(p>=body.length)break;
      const fm=body.slice(p).match(/^([A-Za-z0-9_:-]+)\s*=\s*/);
      if(!fm){p++;continue;}
      const fieldName=fm[1].toLowerCase();
      p+=fm[0].length;
      const val=parseBibValue(body,p,strings);
      fields[fieldName]=val.value;
      p=val.next;
      while(p<body.length&&/\s/.test(body[p]))p++;
      if(body[p]===',')p++;
    }

    const title=decodeLatex(fields.title||'');
    const authors=splitBibAuthors(fields.author||'');
    const doiRaw=decodeLatex(fields.doi||'');
    const doi=D().validDoi(doiRaw)||'';
    const journal=decodeLatex(fields.journal||fields.booktitle||fields.publisher||'');
    const pubYear=extractYear(fields.year||fields.date||'');
    const date=cleanIsoDate(fields.date||'');
    const abstractText=decodeLatex(fields.abstract||'');
    const keywords=normalizeKeywords(decodeLatex(fields.keywords||'').split(/[,;；]+/));
    const url=cleanSpace(decodeLatex(fields.url||''));
    const pmid=(/^\d{4,10}$/.test(cleanSpace(fields.pmid||''))?cleanSpace(fields.pmid):'')||extractPmidFromUrl(url)||'';
    const pmcid=extractPmcid(fields.pmcid||url||'');
    const seed=normalizeSeed({
      origin:'bibtex',
      type:entryType+(citeKey?`:${citeKey}`:''),
      title,
      authors,
      authorString:authors.join(', '),
      doi,
      pmid,
      pmcid,
      journal,
      pubYear,
      date,
      abstractText,
      keywords,
      url
    },'bibtex');
    if(seed)records.push(seed);
    void closer;
  }
  return records;
}

function parseIdentifiers(text){
  const src=stripBom(text);
  const found=[];
  const seen=new Set();
  const push=(seed)=>{
    const norm=normalizeSeed(seed,'identifier');
    if(norm&&!seen.has(norm.id)){
      seen.add(norm.id);
      found.push(norm);
    }
  };

  // 1. DOIs (raw, doi:, or doi.org URL)
  const doiMatches=[...src.matchAll(/(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)?(10\.\d{4,9}\/[^\s<>"',;)\]}]+)/gi)];
  const doiSpans=[];
  for(const m of doiMatches){
    const raw=m[1].replace(/[.,;:!?)\]}>]+$/,'');
    const valid=D().validDoi(raw);
    if(valid){
      doiSpans.push([m.index,m.index+m[0].length]);
      push({doi:valid,url:`https://doi.org/${valid}`,origin:'identifier'});
    }
  }

  // 2. PMCIDs (raw or PMC URL)
  for(const m of src.matchAll(/\b(PMC\d{4,12})\b/gi)){
    const pmcid=m[1].toUpperCase();
    push({pmcid,url:`https://pmc.ncbi.nlm.nih.gov/articles/${pmcid}/`,origin:'identifier'});
  }

  // 3. Explicit PubMed URLs
  const pmidUrlRe=/https?:\/\/(?:pubmed\.ncbi\.nlm\.nih\.gov|www\.ncbi\.nlm\.nih\.gov\/pubmed)\/(\d{4,10})\/?/gi;
  for(const m of src.matchAll(pmidUrlRe)){
    push({pmid:m[1],url:`https://pubmed.ncbi.nlm.nih.gov/${m[1]}/`,origin:'identifier'});
  }

  // 4. Explicit PMID: 12345678 tokens
  for(const m of src.matchAll(/\bPMID\s*[:#]?\s*(\d{4,10})\b/gi)){
    push({pmid:m[1],url:`https://pubmed.ncbi.nlm.nih.gov/${m[1]}/`,origin:'identifier'});
  }

  // 5. Standalone bare numeric PMIDs (6-9 digits) not inside a DOI or URL
  for(const line of src.split(/[\r\n,;，；\s]+/)){
    const tok=line.trim().replace(/[.)\]]+$/,'');
    if(/^\d{6,9}$/.test(tok)){
      const inDoi=doiSpans.some(([s,e])=>src.slice(s,e).includes(tok));
      if(!inDoi)push({pmid:tok,url:`https://pubmed.ncbi.nlm.nih.gov/${tok}/`,origin:'identifier'});
    }
  }

  return found;
}

function reconstructAbstract(inv){
  if(!inv||typeof inv!=='object')return '';
  const words=[];
  for(const [word,positions] of Object.entries(inv)){
    if(!Array.isArray(positions))continue;
    for(const n of positions){
      if(Number.isInteger(n)&&n>=0&&n<15000)words[n]=word;
    }
  }
  return cleanSpace(words.filter(Boolean).join(' '));
}

function seedFromOpenAlexHit(hit){
  if(!hit||typeof hit!=='object')return null;
  const doi=D().validDoi(hit.doi)||'';
  const title=D().plain(hit.title||'');
  const abstractText=reconstructAbstract(hit.abstract_inverted_index);
  const authors=uniq((hit.authorships||[]).map(a=>cleanSpace(a?.author?.display_name||'')));
  const journal=D().plain(hit.primary_location?.source?.display_name||'');
  const date=D().iso(hit.publication_date)||'';
  const pubYear=extractYear(date);
  const pmid=String(hit.ids?.pmid||'').match(/(\d{4,10})\/?$/)?.[1]||'';
  const pmcid=extractPmcid(hit.ids?.pmcid||'');
  const openalexId=String(hit.id||'').split('/').pop()||'';
  return {doi,title,abstractText,authors,authorString:authors.join(', '),journal,date,pubYear,pmid,pmcid,openalexId};
}

function mergeSeedFields(base,incoming){
  const merged={...base};
  if(!merged.title&&incoming.title)merged.title=incoming.title;
  if(!merged.abstractText&&incoming.abstractText)merged.abstractText=incoming.abstractText;
  if((!merged.authors||!merged.authors.length)&&incoming.authors?.length){
    merged.authors=incoming.authors.slice();
    merged.authorString=incoming.authorString||incoming.authors.join(', ');
  }
  if(!merged.journal&&incoming.journal)merged.journal=incoming.journal;
  if(!merged.pubYear&&incoming.pubYear)merged.pubYear=incoming.pubYear;
  if(!merged.date&&incoming.date)merged.date=incoming.date;
  if(!merged.pmid&&incoming.pmid)merged.pmid=incoming.pmid;
  if(!merged.pmcid&&incoming.pmcid)merged.pmcid=incoming.pmcid;
  if(!merged.openalexId&&incoming.openalexId)merged.openalexId=incoming.openalexId;
  if(incoming.keywords?.length)merged.keywords=normalizeKeywords([...(merged.keywords||[]),...incoming.keywords]);
  if(!merged.url&&incoming.url)merged.url=incoming.url;
  merged.tokens=normalizeSeedTokens(merged);
  merged.id=makeSeedId(merged);
  return merged;
}

async function resolveSeedMetadata(seeds,fetchFn=globalThis.fetch,opts={}){
  const list=(seeds||[]).map(s=>normalizeSeed(s,s?.origin||'manual')).filter(Boolean);
  const errors=[];
  let resolved=0,failed=0;
  if(!list.length||typeof fetchFn!=='function'){
    return {seeds:list,resolved,failed,errors};
  }
  const force=!!opts.force;
  const targets=list.filter(s=>s.doi&&(force||!s.title||!s.abstractText||!s.authors?.length));
  const byDoi=new Map();
  for(const s of targets){
    if(!byDoi.has(s.doi))byDoi.set(s.doi,[]);
    byDoi.get(s.doi).push(s);
  }
  const uniqueDois=[...byDoi.keys()].filter(d=>!/[|"\\]/.test(d));
  const select='id,doi,title,publication_date,primary_location,authorships,abstract_inverted_index,ids';
  const chunkSize=Math.min(25,Math.max(1,opts.chunkSize||25));

  for(let i=0;i<uniqueDois.length;i+=chunkSize){
    const chunk=uniqueDois.slice(i,i+chunkSize);
    const params=new URLSearchParams({
      filter:'doi:'+chunk.join('|'),
      per_page:String(chunk.length),
      select
    });
    const url=`https://api.openalex.org/works?${params.toString()}`;
    try{
      const res=await fetchFn(url,{referrerPolicy:'no-referrer'});
      if(!res||!res.ok)throw new Error(`HTTP ${res?.status||'error'}`);
      const data=await res.json();
      const hits=Array.isArray(data?.results)?data.results:[];
      for(const hit of hits){
        const extra=seedFromOpenAlexHit(hit);
        if(!extra?.doi||!byDoi.has(extra.doi))continue;
        for(const s of byDoi.get(extra.doi)){
          const idx=list.indexOf(s);
          if(idx>=0){
            list[idx]=mergeSeedFields(list[idx],extra);
            resolved++;
          }
        }
      }
    }catch(e){
      failed+=chunk.length;
      errors.push(String(e?.message||e||'OpenAlex resolution failed'));
    }
  }

  return {seeds:list,resolved,failed,errors};
}

// ---------------------------------------------------------------------------
// 2. Profile Persistence & Explicit Feedback
// ---------------------------------------------------------------------------

function emptyProfile(){
  return {
    version:SCHEMA_VERSION,
    updatedAt:new Date().toISOString(),
    seeds:[],
    feedback:{},
    settings:{
      enabled:true,
      exploreRatio:0.2,
      hideDismissed:true
    }
  };
}

function normalizeProfile(raw){
  if(!raw||typeof raw!=='object')return emptyProfile();
  const seeds=[];
  const seenIds=new Set();
  for(const s of Array.isArray(raw.seeds)?raw.seeds:[]){
    const ns=normalizeSeed(s,s?.origin||'manual');
    if(ns&&!seenIds.has(ns.id)){
      seenIds.add(ns.id);
      seeds.push(ns);
    }
  }
  const feedback={};
  if(raw.feedback&&typeof raw.feedback==='object'&&!Array.isArray(raw.feedback)){
    for(const [k,v] of Object.entries(raw.feedback)){
      if(!k||!v||typeof v!=='object'||!FEEDBACK_STATES.has(v.state))continue;
      const entry={state:v.state,at:typeof v.at==='string'?v.at:new Date().toISOString()};
      if(typeof v.doi==='string'&&v.doi)entry.doi=D().validDoi(v.doi)||v.doi;
      if(typeof v.title==='string'&&v.title)entry.title=D().plain(v.title);
      if(Number.isInteger(v.area)&&v.area>=-1&&v.area<=2)entry.area=v.area;
      if(Array.isArray(v.tokens))entry.tokens=uniq(v.tokens.filter(t=>typeof t==='string'&&t.length>=3&&!isExtraStop(t))).slice(0,40);
      if(typeof v.journal==='string'&&v.journal)entry.journal=D().plain(v.journal);
      feedback[k]=entry;
    }
  }
  const rs=raw.settings&&typeof raw.settings==='object'?raw.settings:{};
  const ratio=Number.isFinite(Number(rs.exploreRatio))?Math.min(0.4,Math.max(0,Number(rs.exploreRatio))):0.2;
  return {
    version:SCHEMA_VERSION,
    updatedAt:typeof raw.updatedAt==='string'?raw.updatedAt:new Date().toISOString(),
    seeds,
    feedback,
    settings:{
      enabled:rs.enabled!==false,
      exploreRatio:ratio,
      hideDismissed:rs.hideDismissed!==false
    }
  };
}

function getStorage(storage){
  if(storage)return storage;
  try{return globalThis.localStorage||null;}catch{return null;}
}

function loadProfile(storage){
  const st=getStorage(storage);
  if(!st||typeof st.getItem!=='function')return emptyProfile();
  try{
    const raw=st.getItem(STORAGE_KEY);
    if(!raw)return emptyProfile();
    return normalizeProfile(JSON.parse(raw));
  }catch{
    return emptyProfile();
  }
}

function saveProfile(storage,profile){
  const st=getStorage(storage);
  if(!st||typeof st.setItem!=='function')return false;
  try{
    const clean=normalizeProfile({...profile,updatedAt:new Date().toISOString()});
    st.setItem(STORAGE_KEY,JSON.stringify(clean));
    return true;
  }catch{
    return false;
  }
}

function sameSeed(a,b){
  const d=D();
  if(!a||!b)return false;
  if(a.id&&b.id&&a.id===b.id)return true;
  if(a.doi&&b.doi&&d.doi(a.doi)===d.doi(b.doi))return true;
  if(a.pmid&&b.pmid&&String(a.pmid)===String(b.pmid))return true;
  if(a.pmcid&&b.pmcid&&String(a.pmcid).toUpperCase()===String(b.pmcid).toUpperCase())return true;
  const ta=d.titleKey(a.title||''),tb=d.titleKey(b.title||'');
  return ta.length>=16&&ta===tb;
}

function addSeeds(profile,incomingSeeds){
  const base=normalizeProfile(profile);
  const nextSeeds=base.seeds.slice();
  let added=0,merged=0,skipped=0;
  for(const raw of Array.isArray(incomingSeeds)?incomingSeeds:[incomingSeeds]){
    const s=normalizeSeed(raw,raw?.origin||'manual');
    if(!s){skipped++;continue;}
    const idx=nextSeeds.findIndex(x=>sameSeed(x,s));
    if(idx>=0){
      const before=JSON.stringify(nextSeeds[idx]);
      const combined=mergeSeedFields(nextSeeds[idx],s);
      if(JSON.stringify(combined)!==before){
        nextSeeds[idx]=combined;
        merged++;
      }else{
        skipped++;
      }
    }else{
      nextSeeds.push(s);
      added++;
    }
  }
  return {
    profile:{...base,seeds:nextSeeds,updatedAt:new Date().toISOString()},
    added,
    merged,
    skipped
  };
}

function removeSeed(profile,seedId){
  const base=normalizeProfile(profile);
  const target=String(seedId||'').trim();
  const targetDoi=D().validDoi(target);
  const nextSeeds=base.seeds.filter(s=>
    s.id!==target&&
    (!targetDoi||s.doi!==targetDoi)&&
    s.pmid!==target&&
    s.pmcid!==target.toUpperCase()
  );
  return {...base,seeds:nextSeeds,updatedAt:new Date().toISOString()};
}

function exportProfileJSON(profile){
  const clean=normalizeProfile(profile);
  return JSON.stringify({
    type:'PlantKit.profile',
    version:SCHEMA_VERSION,
    exportedAt:new Date().toISOString(),
    profile:clean
  },null,2);
}

function importProfileJSON(jsonText){
  let parsed;
  try{
    parsed=JSON.parse(stripBom(jsonText));
  }catch{
    throw new Error('JSON 解析失败，请确认导出文件完整');
  }
  if(!parsed||typeof parsed!=='object')throw new Error('无效的个人画像文件');
  if(parsed.type&&parsed.type!=='PlantKit.profile')throw new Error('文件类型不是 PlantKit 个人画像');
  const candidate=parsed.profile&&typeof parsed.profile==='object'?parsed.profile:parsed;
  if(!Array.isArray(candidate.seeds)&&typeof candidate.feedback!=='object'){
    throw new Error('个人画像缺少 seeds 或 feedback 字段');
  }
  return normalizeProfile(candidate);
}

function rowKey(rowOrId){
  const d=D();
  if(typeof rowOrId==='string'){
    const raw=rowOrId.trim();
    const dv=d.validDoi(raw);
    return dv||raw.toLowerCase();
  }
  if(rowOrId&&typeof rowOrId==='object'){
    return d.identity(rowOrId);
  }
  return '';
}

function setFeedback(profile,rowOrId,state){
  if(state!==null&&!FEEDBACK_STATES.has(state)){
    throw new TypeError(`Invalid feedback state: ${String(state)}`);
  }
  const base=normalizeProfile(profile);
  const key=rowKey(rowOrId);
  if(!key)return base;
  const feedback={...base.feedback};
  if(state===null){
    delete feedback[key];
  }else{
    const entry={state,at:new Date().toISOString()};
    if(rowOrId&&typeof rowOrId==='object'){
      const d=D();
      const dv=d.validDoi(rowOrId.doi);
      if(dv)entry.doi=dv;
      if(rowOrId.title)entry.title=d.plain(rowOrId.title);
      if(rowOrId.journalTitle)entry.journal=d.plain(rowOrId.journalTitle);
      const assessment=d.assess(rowOrId);
      entry.area=assessment.area;
      if(state==='like'||state==='dismiss'){
        // Lightweight snapshot tokens so feedback immediately shapes future ranking.
        entry.tokens=normalizeSeedTokens({
          title:rowOrId.title||'',
          abstractText:rowOrId.abstractText||''
        }).slice(0,40);
      }
    }
    feedback[key]=entry;
  }
  return {...base,feedback,updatedAt:new Date().toISOString()};
}

// ---------------------------------------------------------------------------
// 3. Explainable Personal Reranker + Anti-Filter-Bubble Exploration
// ---------------------------------------------------------------------------

function buildProfileModel(profile){
  const p=normalizeProfile(profile);
  const d=D();
  const seedTermWeight=new Map();
  const seedTitleTerms=new Set();
  const seedDois=new Set();
  const areaCounts=[0,0,0];
  const likeTermWeight=new Map();
  const dismissTermWeight=new Map();

  for(const s of p.seeds){
    if(s.doi)seedDois.add(s.doi);
    const titleToks=new Set(extractTitleTokens(s.title));
    const kwToks=new Set(normalizeKeywords(s.keywords).flatMap(k=>fastTokens(k)));
    for(const t of titleToks)seedTitleTerms.add(t);
    const allToks=uniq([...(s.tokens||[]),...titleToks,...kwToks]);
    for(const t of allToks){
      const w=titleToks.has(t)?2.0:kwToks.has(t)?2.2:1.0;
      const symBoost=isSymbolLike(t)?1.35:1.0;
      seedTermWeight.set(t,(seedTermWeight.get(t)||0)+w*symBoost);
    }
    if(s.title||s.abstractText){
      const a=d.assess({title:s.title,abstractText:s.abstractText,doi:s.doi});
      if(a.area>=0&&a.area<=2)areaCounts[a.area]++;
    }
  }

  for(const entry of Object.values(p.feedback)){
    if(entry.state==='like'){
      if(entry.area>=0&&entry.area<=2)areaCounts[entry.area]++;
      for(const t of entry.tokens||[]){
        likeTermWeight.set(t,(likeTermWeight.get(t)||0)+(isSymbolLike(t)?1.3:0.9));
      }
    }else if(entry.state==='dismiss'){
      for(const t of entry.tokens||[]){
        dismissTermWeight.set(t,(dismissTermWeight.get(t)||0)+0.8);
      }
    }
  }

  // Contrastive negative terms: never penalize terms actively endorsed by user seeds or likes.
  const contrastiveDismiss=new Map();
  for(const [t,w] of dismissTermWeight){
    if(!seedTermWeight.has(t)&&!likeTermWeight.has(t)){
      contrastiveDismiss.set(t,Math.min(2.0,w));
    }
  }

  const hasSignals=p.seeds.length>0||Object.keys(p.feedback).length>0;
  return {
    profile:p,
    hasSignals,
    seedTermWeight,
    seedTitleTerms,
    seedDois,
    likeTermWeight,
    contrastiveDismiss,
    areaCounts
  };
}

function scoreRowWithModel(row,model){
  const d=D();
  const key=d.identity(row);
  const fbEntry=model.profile.feedback[key]||null;
  const feedback=fbEntry?.state||null;
  const dismissed=feedback==='dismiss';

  const titleToks=new Set(extractTitleTokens(row.title));
  const rowToks=normalizeSeedTokens(row);
  const caseMap=preserveCasingMap(`${row.title||''} ${row.abstractText||''}`);
  const pretty=t=>caseMap.get(t)||t;

  let boost=0;
  let penalty=0;
  const matchedSeeds=[];
  const termScores=new Map();

  // Direct seed DOI linkage (e.g. citation expansion or exact match)
  const linkedSeedDois=uniq([...(row.seedMatches||[]).map(d.validDoi),...(row.related||[]).map(d.validDoi),...(row.inferredRelated||[]).map(d.validDoi)]).filter(Boolean);
  const directSeedHits=linkedSeedDois.filter(sd=>model.seedDois.has(sd));

  for(const seed of model.profile.seeds){
    const sToks=new Set(seed.tokens||[]);
    const sTitleToks=new Set(extractTitleTokens(seed.title));
    let overlapScore=0;
    const shared=[];
    for(const t of rowToks){
      if(!sToks.has(t)&&!sTitleToks.has(t))continue;
      const w=(sTitleToks.has(t)?1.4:0.8)*(titleToks.has(t)?1.35:1.0)*(isSymbolLike(t)?1.4:1.0);
      overlapScore+=w;
      shared.push({term:t,w});
      termScores.set(t,(termScores.get(t)||0)+w);
    }
    const isDirectLink=(seed.doi&&directSeedHits.includes(seed.doi))||(seed.doi&&d.validDoi(row.doi)===seed.doi);
    if(isDirectLink||shared.length>=2||overlapScore>=2.4){
      if(isDirectLink)overlapScore+=2.2;
      shared.sort((a,b)=>b.w-a.w||a.term.localeCompare(b.term));
      matchedSeeds.push({
        id:seed.id,
        title:seed.title||seed.doi||seed.pmid||seed.id,
        doi:seed.doi||'',
        overlap:round2(overlapScore),
        terms:shared.slice(0,4).map(x=>pretty(x.term))
      });
    }
  }
  matchedSeeds.sort((a,b)=>b.overlap-a.overlap||a.id.localeCompare(b.id));

  if(matchedSeeds.length){
    const top=matchedSeeds[0].overlap;
    const secondary=matchedSeeds.slice(1,3).reduce((acc,s)=>acc+s.overlap*0.25,0);
    boost+=Math.min(5.0,(top*0.65)+secondary);
  }

  // Explicit like feedback + similarity to liked papers
  if(feedback==='like')boost+=2.5;
  let likeSim=0;
  const likeShared=[];
  for(const t of rowToks){
    const lw=model.likeTermWeight.get(t);
    if(!lw)continue;
    const w=Math.min(2.0,lw)*(titleToks.has(t)?1.2:0.7);
    likeSim+=w;
    likeShared.push({term:t,w});
    termScores.set(t,(termScores.get(t)||0)+w*0.8);
  }
  if(likeShared.length>=2||likeSim>=2.2){
    boost+=Math.min(2.5,likeSim*0.35);
  }

  // Explicit dismiss penalty + gentle contrastive dismiss similarity
  if(dismissed){
    penalty+=10.0;
  }else if(model.contrastiveDismiss.size){
    let disSim=0;
    let disHits=0;
    for(const t of rowToks){
      const dw=model.contrastiveDismiss.get(t);
      if(!dw)continue;
      disHits++;
      disSim+=dw*(titleToks.has(t)?1.2:0.6);
    }
    if(disHits>=2){
      penalty+=Math.min(2.2,disSim*0.35);
    }
  }

  const matchedTerms=[...termScores.entries()]
    .sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0]))
    .slice(0,6)
    .map(([t])=>pretty(t));

  let reason='';
  if(dismissed){
    reason='已标记不感兴趣（可随时撤销）';
  }else if(feedback==='like'){
    reason=matchedTerms.length?`已标为感兴趣 · 匹配词：${matchedTerms.slice(0,3).join(', ')}`:'已标为感兴趣';
  }else if(matchedSeeds.length){
    const top=matchedSeeds[0];
    const label=top.title.length>26?top.title.slice(0,26)+'…':top.title;
    reason=top.terms.length
      ?`与「${label}」共享 ${top.terms.join(', ')}`
      :`关联导入种子「${label}」`;
  }else if(likeShared.length>=2){
    reason=`与近期感兴趣文献共享 ${matchedTerms.slice(0,3).join(', ')}`;
  }else if(penalty>0){
    reason='含已忽略文献相似主题词，适度降权';
  }else{
    reason='未命中个人偏好词（保留客观相关性）';
  }

  boost=round2(boost);
  penalty=round2(penalty);
  const net=round2(boost-penalty);
  return {boost,penalty,net,matchedSeeds,matchedTerms,feedback,dismissed,reason};
}

function scoreForUser(row,profile){
  return scoreRowWithModel(row,buildProfileModel(profile));
}

function defaultObjectiveSort(a,b){
  const d=D();
  const aa=d.assess(a),bb=d.assess(b);
  if(bb.level!==aa.level)return bb.level-aa.level;
  const da=d.dateOf(a)||'',db=d.dateOf(b)||'';
  if(db!==da)return db.localeCompare(da);
  return d.identity(a).localeCompare(d.identity(b));
}

function rerankFeed(rows,profile,opts={}){
  const d=D();
  const list=Array.isArray(rows)?rows.filter(Boolean):[];
  const baseSort=typeof opts.defaultSort==='function'?opts.defaultSort:defaultObjectiveSort;
  const enabled=opts.enabled!==undefined?!!opts.enabled:(profile?.settings?.enabled!==false);
  const limit=Number.isInteger(opts.limit)&&opts.limit>0?opts.limit:20;
  const hideDismissed=opts.hideDismissed!==undefined?!!opts.hideDismissed:(profile?.settings?.hideDismissed!==false);
  const exploreRatio=Number.isFinite(opts.exploreRatio)?Math.min(0.4,Math.max(0,opts.exploreRatio)):(profile?.settings?.exploreRatio??0.2);

  const model=buildProfileModel(profile);
  const exploredIds=new Set();
  const scores=new Map();

  if(!enabled||!model.hasSignals){
    const sorted=list.slice().sort(baseSort).slice(0,limit);
    return {rows:sorted,hiddenDismissedCount:0,exploredIds,scores};
  }

  let hiddenDismissedCount=0;
  const enriched=[];
  for(const row of list){
    const id=d.identity(row);
    const personal=scoreRowWithModel(row,model);
    scores.set(id,personal);
    if(hideDismissed&&personal.dismissed){
      hiddenDismissedCount++;
      continue;
    }
    const assessment=d.assess(row);
    const date=d.dateOf(row)||'';
    // Base objective score preserves strict tier respect (never lets L0 noise leapfrog L3).
    const objectiveScore=assessment.level*3.0+(row.lab?1.5:0)+(row.pdbEntries?.length?0.6:0);
    const exploitScore=objectiveScore+personal.net;
    enriched.push({row,id,personal,assessment,date,exploitScore});
  }

  enriched.sort((a,b)=>
    (b.exploitScore-a.exploitScore)||
    (b.assessment.level-a.assessment.level)||
    b.date.localeCompare(a.date)||
    a.id.localeCompare(b.id)
  );

  const targetSize=Math.min(limit,enriched.length);
  if(targetSize===0){
    return {rows:[],hiddenDismissedCount,exploredIds,scores};
  }

  // Reserve ~15%-20% exploratory slots (at least 1 when >=5 items, 2 when >=8 items at ratio >=0.2).
  const wantExplore=exploreRatio>0&&targetSize>=5
    ?Math.min(Math.floor(targetSize/2),Math.max(1,Math.round(targetSize*exploreRatio)))
    :0;

  if(wantExplore===0){
    return {rows:enriched.slice(0,targetSize).map(x=>x.row),hiddenDismissedCount,exploredIds,scores};
  }

  // Determine under-represented directions based on user seeds + likes.
  const minAreaCount=Math.min(...model.areaCounts);
  const underRepAreas=new Set();
  model.areaCounts.forEach((c,idx)=>{if(c===minAreaCount)underRepAreas.add(idx);});

  // Top exploit core that exploration should not displace (#1..#(targetSize-wantExplore)).
  const exploitCore=enriched.slice(0,targetSize-wantExplore);
  const coreIds=new Set(exploitCore.map(x=>x.id));
  const pool=enriched.slice(targetSize-wantExplore);

  // Score exploration candidates: prioritize high objective relevance, under-represented direction, novelty, and recency.
  const exploreCandidates=pool
    .filter(x=>!x.personal.dismissed&&x.personal.feedback!=='done')
    .map(x=>{
      const area=x.assessment.area;
      const underRepBonus=area>=0&&underRepAreas.has(area)?2.4:0;
      const noveltyBonus=x.personal.matchedSeeds.length===0&&x.personal.feedback!=='like'?1.8:0;
      const qualityScore=x.assessment.level>=2?2.2:x.assessment.level===1?0.8:-1.5;
      const pdbBonus=x.row.pdbEntries?.length?0.5:0;
      const exploreScore=qualityScore+underRepBonus+noveltyBonus+pdbBonus;
      return {...x,exploreScore};
    })
    .sort((a,b)=>
      (b.exploreScore-a.exploreScore)||
      (b.assessment.level-a.assessment.level)||
      b.date.localeCompare(a.date)||
      a.id.localeCompare(b.id)
    );

  const pickedExplore=[];
  const pickedAreas=new Set();
  // Pass 1: maximize direction diversity among strong exploratory candidates.
  for(const cand of exploreCandidates){
    if(pickedExplore.length>=wantExplore)break;
    if(cand.assessment.level>=1&&!pickedAreas.has(cand.assessment.area)){
      pickedExplore.push(cand);
      if(cand.assessment.area>=0)pickedAreas.add(cand.assessment.area);
    }
  }
  // Pass 2: fill remaining explore slots by highest exploreScore.
  for(const cand of exploreCandidates){
    if(pickedExplore.length>=wantExplore)break;
    if(!pickedExplore.some(p=>p.id===cand.id)){
      pickedExplore.push(cand);
    }
  }

  for(const e of pickedExplore)exploredIds.add(e.id);

  // Interleave explore picks evenly (never displacing slot 0; e.g. Top 8 -> indices 3 and 7).
  const finalItems=exploitCore.slice();
  const slotPositions=[];
  for(let k=0;k<pickedExplore.length;k++){
    const pos=Math.min(targetSize-1,Math.max(1,Math.floor(((k+1)*targetSize)/pickedExplore.length)-1));
    slotPositions.push(pos);
  }
  pickedExplore.forEach((item,k)=>{
    const insertAt=Math.min(finalItems.length,slotPositions[k]);
    finalItems.splice(insertAt,0,item);
  });

  // Backfill if needed (should never happen unless pool had fewer items than wantExplore).
  if(finalItems.length<targetSize){
    for(const item of enriched){
      if(finalItems.length>=targetSize)break;
      if(!coreIds.has(item.id)&&!exploredIds.has(item.id)){
        finalItems.push(item);
      }
    }
  }

  return {
    rows:finalItems.slice(0,targetSize).map(x=>x.row),
    hiddenDismissedCount,
    exploredIds,
    scores
  };
}

// ---------------------------------------------------------------------------
// 4. "找相近研究" (Instant offline similarity + OpenAlex online enrichment)
// ---------------------------------------------------------------------------

const rowVecCache=new WeakMap();
function buildWeightedVector(row){
  const titleStr=String(row.title||'');
  const absStr=String(row.abstractText||'').slice(0,3000);
  const sig=titleStr.length+':'+absStr.length;
  const cached=rowVecCache.get(row);
  if(cached&&cached.sig===sig)return cached.vec;
  const titleToks=extractTitleTokens(titleStr);
  const absToks=fastTokens(absStr);
  const vec=new Map();
  for(let i=0;i<titleToks.length;i++){
    const t=titleToks[i];
    vec.set(t,2.2*(isSymbolLike(t)?1.3:1.0));
  }
  for(let i=0;i<absToks.length;i++){
    const t=absToks[i];
    if(vec.has(t))continue;
    vec.set(t,isSymbolLike(t)?1.3:1.0);
  }
  rowVecCache.set(row,{sig,vec});
  return vec;
}

const corpusCache=new WeakMap();
function getCorpusIndex(rows){
  const cached=corpusCache.get(rows);
  if(cached&&cached.len===rows.length)return cached;
  const d=D();
  const df=new Map();
  const rawVecs=new Array(rows.length);
  for(let i=0;i<rows.length;i++){
    const r=rows[i];
    if(!r){rawVecs[i]=null;continue;}
    const v=buildWeightedVector(r);
    rawVecs[i]=v;
    for(const t of v.keys())df.set(t,(df.get(t)||0)+1);
  }
  const N=rows.length+1;
  const idfMap=new Map();
  for(const [t,c] of df){
    idfMap.set(t,Math.log((N+1)/(c+1))+1);
  }
  // Build inverted postings (term -> [{ idx, wt }]) so query time only touches rows sharing a term!
  const postings=new Map();
  const meta=new Array(rows.length);
  for(let i=0;i<rows.length;i++){
    const r=rows[i];
    const v=rawVecs[i];
    if(!r||!v){meta[i]=null;continue;}
    let normSq=0;
    for(const [t,w] of v){
      const wt=w*idfMap.get(t);
      normSq+=wt*wt;
      let list=postings.get(t);
      if(!list){list=[];postings.set(t,list);}
      list.push({idx:i,wt});
    }
    meta[i]={
      id:d.identity(r),
      doi:d.validDoi(r.doi),
      pmid:r.pmid?String(r.pmid):'',
      norm:Math.sqrt(normSq)||1,
      related:(r.related||[]).map(d.validDoi).filter(Boolean),
      seeds:(r.seedMatches||[]).map(d.validDoi).filter(Boolean)
    };
  }
  const entry={len:rows.length,postings,meta,idfMap,defaultIdf:Math.log(N+1)+1};
  corpusCache.set(rows,entry);
  return entry;
}

const rowAreaCache=new WeakMap();
function cachedArea(row){
  const sig=(row.title?.length||0)+':'+(row.abstractText?.length||0);
  const c=rowAreaCache.get(row);
  if(c&&c.sig===sig)return c.area;
  const area=D().assess(row).area;
  rowAreaCache.set(row,{sig,area});
  return area;
}

function findLocalSimilar(targetRow,localRows,limit=8){
  const d=D();
  const rows=Array.isArray(localRows)?localRows:[];
  const targetId=d.identity(targetRow);
  const targetDoi=d.validDoi(targetRow.doi);
  const targetPmid=targetRow.pmid?String(targetRow.pmid):'';
  const targetVec=buildWeightedVector(targetRow);
  if(!rows.length||!targetVec.size)return [];

  const targetRelated=new Set((targetRow.related||[]).map(d.validDoi).filter(Boolean));
  const targetSeeds=new Set((targetRow.seedMatches||[]).map(d.validDoi).filter(Boolean));
  const {postings,meta,idfMap,defaultIdf}=getCorpusIndex(rows);

  let targetNormSq=0;
  const targetWeighted=[];
  for(const [t,w] of targetVec){
    const tw=w*(idfMap.get(t)??defaultIdf);
    targetWeighted.push([t,tw]);
    targetNormSq+=tw*tw;
  }
  const targetNorm=Math.sqrt(targetNormSq)||1;

  // Inverted index accumulation: O(sum of posting lengths for target terms) — typically < 2 ms!
  const acc=new Map();
  for(let k=0;k<targetWeighted.length;k++){
    const [t,tw]=targetWeighted[k];
    const list=postings.get(t);
    if(!list)continue;
    for(let j=0;j<list.length;j++){
      const p=list[j];
      let slot=acc.get(p.idx);
      if(!slot){slot={dot:0,shared:[]};acc.set(p.idx,slot);}
      const contrib=p.wt*tw;
      slot.dot+=contrib;
      slot.shared.push({term:t,contrib});
    }
  }

  // Ensure version-linked papers are considered even with minimal token overlap.
  if(targetRelated.size||targetDoi){
    for(let i=0;i<meta.length;i++){
      const m=meta[i];
      if(!m||acc.has(i))continue;
      if((m.doi&&targetRelated.has(m.doi))||(targetDoi&&m.related.includes(targetDoi))){
        acc.set(i,{dot:0,shared:[]});
      }
    }
  }

  const rawScored=[];
  for(const [idx,slot] of acc){
    const m=meta[idx];
    if(!m)continue;
    if(m.id===targetId)continue;
    if(targetDoi&&m.doi===targetDoi)continue;
    if(targetPmid&&m.pmid===targetPmid)continue;
    const linked=(m.doi&&targetRelated.has(m.doi))||(targetDoi&&m.related.includes(targetDoi));
    const sharedSeed=targetSeeds.size>0&&m.seeds.some(sd=>targetSeeds.has(sd));
    if(!linked&&slot.shared.length<1)continue;
    const cosine=slot.dot/(targetNorm*m.norm);
    const baseScore=cosine+(linked?0.35:0)+(sharedSeed?0.12:0);
    if(baseScore<=0.04&&!linked&&slot.shared.length<2)continue;
    rawScored.push({row:rows[idx],baseScore,linked,shared:slot.shared});
  }

  // Only call PlantDiscovery.assess (cached) on the shortlist.
  rawScored.sort((a,b)=>b.baseScore-a.baseScore);
  const shortlist=rawScored.slice(0,Math.max(limit*3,24));
  const targetArea=shortlist.length?cachedArea(targetRow):-1;
  const targetCase=shortlist.length?preserveCasingMap(`${targetRow.title||''} ${targetRow.abstractText||''}`):new Map();

  const scored=shortlist.map(({row,baseScore,linked,shared})=>{
    const sameArea=targetArea>=0&&shared.length>=1&&cachedArea(row)===targetArea;
    const score=round4(baseScore+(sameArea?0.05:0));
    shared.sort((a,b)=>b.contrib-a.contrib||a.term.localeCompare(b.term));
    return {row,score,linked,shared};
  });

  scored.sort((a,b)=>b.score-a.score||d.identity(a.row).localeCompare(d.identity(b.row)));
  return scored.slice(0,limit).map(({row,score,linked,shared})=>{
    const candCase=preserveCasingMap(`${row.title||''} ${row.abstractText||''}`);
    const topTerms=shared.slice(0,4).map(x=>targetCase.get(x.term)||candCase.get(x.term)||x.term);
    let reason;
    if(linked){
      reason='存在预印本/正式发表版本关联';
    }else if(topTerms.length){
      reason=`与该文共享 ${shared.length} 个核心词：${topTerms.join(', ')}`;
    }else{
      reason=`同属「${d.areas[targetArea]||'相邻方向'}」主题`;
    }
    return {row,source:'local',score,sharedTerms:topTerms,reason};
  });
}

async function fetchOpenAlexSimilar(targetDoi,fetchFn,limit=8,timeoutMs=8000){
  const d=D();
  if(!targetDoi||typeof fetchFn!=='function')return [];
  const abort=typeof AbortController==='function'?new AbortController():null;
  const timer=abort?setTimeout(()=>abort.abort(),timeoutMs):null;
  try{
    const reqInit={referrerPolicy:'no-referrer',...(abort?{signal:abort.signal}:{})};
    const workUrl=`https://api.openalex.org/works/https://doi.org/${encodeURIComponent(targetDoi)}?select=id,doi,title,related_works,referenced_works`;
    const workRes=await fetchFn(workUrl,reqInit);
    if(!workRes||!workRes.ok)return [];
    const work=await workRes.json();
    const relatedIds=uniq((work?.related_works||[]).map(x=>String(x||'').split('/').pop()).filter(x=>/^W\d+$/.test(x))).slice(0,20);
    if(!relatedIds.length)return [];

    const params=new URLSearchParams({
      filter:'openalex:'+relatedIds.join('|'),
      per_page:String(Math.min(25,relatedIds.length)),
      select:'id,doi,title,publication_date,primary_location,authorships,abstract_inverted_index,type,is_retracted,ids,open_access,cited_by_count'
    });
    const listRes=await fetchFn(`https://api.openalex.org/works?${params.toString()}`,reqInit);
    if(!listRes||!listRes.ok)return [];
    const listData=await listRes.json();
    const hits=Array.isArray(listData?.results)?listData.results:[];

    const out=[];
    const orderMap=new Map(relatedIds.map((id,i)=>[id,i]));
    for(const hit of hits){
      const title=d.plain(hit?.title||'');
      if(!title||SOFTWARE_REF_RE.test(title))continue;
      const row=d.oaRow(hit);
      if(!row)continue;
      if(Number.isFinite(hit.cited_by_count))row.citedByCount=hit.cited_by_count;
      if(d.validDoi(row.doi)===targetDoi)continue;
      if(SOFTWARE_REF_RE.test(row.title||''))continue;
      const oaId=String(hit.id||'').split('/').pop();
      const rankIdx=orderMap.has(oaId)?orderMap.get(oaId):relatedIds.length;
      const score=round4(Math.max(0.2,1-rankIdx/(relatedIds.length+2)));
      out.push({
        row,
        source:'openalex',
        score,
        sharedTerms:[],
        reason:'OpenAlex 共引/主题相近'
      });
    }
    out.sort((a,b)=>b.score-a.score||((b.row.citedByCount||0)-(a.row.citedByCount||0)));
    return out.slice(0,limit);
  }catch{
    return [];
  }finally{
    if(timer)clearTimeout(timer);
  }
}

async function findSimilar(targetRow,localRows=[],opts={}){
  if(!targetRow||typeof targetRow!=='object')return [];
  const d=D();
  const limit=Number.isInteger(opts.limit)&&opts.limit>0?opts.limit:8;
  const online=opts.online!==false;
  const fetchFn=opts.fetchFn??globalThis.fetch;
  const targetDoi=d.validDoi(targetRow.doi);

  const localHits=findLocalSimilar(targetRow,localRows,limit);
  if(!online||!targetDoi||typeof fetchFn!=='function'){
    return localHits.slice(0,limit);
  }

  const onlineHits=await fetchOpenAlexSimilar(targetDoi,fetchFn,limit,opts.timeoutMs||8000);
  if(!onlineHits.length){
    return localHits.slice(0,limit);
  }

  const seenDois=new Set(targetDoi?[targetDoi]:[]);
  const seenTitles=new Set();
  const tkTarget=d.titleKey(targetRow.title||'');
  if(tkTarget.length>=20)seenTitles.add(tkTarget);

  const takeUnique=items=>{
    const out=[];
    for(const item of items){
      const dv=d.validDoi(item.row?.doi);
      const tk=d.titleKey(item.row?.title||'');
      if(dv&&seenDois.has(dv))continue;
      if(tk.length>=20&&seenTitles.has(tk))continue;
      if(dv)seenDois.add(dv);
      if(tk.length>=20)seenTitles.add(tk);
      out.push(item);
    }
    return out;
  };

  // Reserve balanced slots so both instant local context and OpenAlex external discovery surface cleanly.
  const dedupLocal=takeUnique(localHits);
  const dedupOnline=takeUnique(onlineHits);
  const localCap=Math.min(dedupLocal.length,Math.max(limit-dedupOnline.length,Math.ceil(limit/2)));
  const onlineCap=Math.min(dedupOnline.length,limit-localCap);
  const combined=[...dedupLocal.slice(0,localCap),...dedupOnline.slice(0,onlineCap)];
  if(combined.length<limit){
    for(const item of [...dedupLocal.slice(localCap),...dedupOnline.slice(onlineCap)]){
      if(combined.length>=limit)break;
      combined.push(item);
    }
  }
  return combined.slice(0,limit);
}

globalThis.PlantPersonal={
  STORAGE_KEY,
  SCHEMA_VERSION,
  SOFTWARE_REF_RE,
  parseRIS,
  parseBibTeX,
  parseIdentifiers,
  resolveSeedMetadata,
  emptyProfile,
  loadProfile,
  saveProfile,
  addSeeds,
  removeSeed,
  exportProfileJSON,
  importProfileJSON,
  setFeedback,
  scoreForUser,
  rerankFeed,
  findSimilar
};
})();
