import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {cached,validate,abstractHash,digestCandidates} from '../pipeline/analyze.mjs';
const D=globalThis.PlantDiscovery;
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const data=JSON.parse(read('data/discovery.json')),cache=JSON.parse(read('data/digests.json'));
const anchor=data.rows.find(r=>D.assess(r).known&&r.abstractText&&cache[r.doi]?.promptVersion==='xu-abstract-1');
test('DOI and PMID aliases bridge records even with missing flags',()=>{
  const {doi,pmid,title}=anchor;
  const rows=D.merge([{doi:doi.toUpperCase(),title},{pmid,title},{doi,pmid,title}]);
  assert.equal(rows.length,1);
  assert.deepEqual(rows[0].flags,[]);
  assert.equal(D.merge(data.rows).length,data.rows.length);
});
test('version links are reciprocal, with no title-only cross-version merge',()=>{
  // Exercise relations with real identifiers as opaque inputs, independent of metadata availability.
  const r=data.rows.find(r=>r.flags.includes('预印本')&&r.doi);
  const other=data.rows.find(t=>t.flags.includes('正式发表')&&t.doi);
  if(!r||!other)return;
  const [a,b]=D.merge([{...r,related:[other.doi]},{...other,related:[]}]);
  assert.deepEqual(b.related,[a.doi]);
  assert.deepEqual(a.related,[b.doi]);
  assert.equal(D.merge([r,{...r,doi:'',id:r.id+'-separate',flags:['正式发表']}]).length,2);
});
test('calendar windows in China exclude future dates and keep overlapping days',()=>{
  const now=Date.parse('2026-12-29T12:30:00+08:00'),to=D.dateKey(now);
  const match=(offset,range)=>D.ageMatch({firstPublicationDate:D.shift(to,offset)},'published',range,now);
  for(const days of [7,30,90]){
    const range={from:D.shift(to,1-days),to};
    assert(match(1-days,range));assert(!match(-days,range));assert(!match(1,range));
  }
  assert(match(-1,{hours:24}));assert(match(0,{hours:24}));assert(!match(-2,{hours:24}));
  const range={from:'2026-12-02',to:'2026-12-06'};
  assert(match(-23,range));assert(!match(-22,range));assert(!D.iso('2026-02-30'));
  assert.equal(D.dateOf({revisionDate:to},'published'),'');
  assert.equal(D.dateOf({revisionDate:to},'updated'),to);
});
test('MEDLINE preserves online and entry dates without inventing first publication',()=>{
  const r=D.parseMedline(['PMID- '+anchor.pmid,'TI  - '+anchor.title,'DEP - 20261220','EDAT- 2026/12/24 10:00','PT  - Journal Article'].join('\n'))[0];
  assert.equal(D.dateOf(r,'online'),'2026-12-20');assert.equal(D.dateOf(r,'entered'),'2026-12-24');
  assert.equal(r.firstPublicationDate,undefined);
});
test('correction notice, corrected original, concern and retraction remain distinct',()=>{
  for(const [type,flag] of [['Published Erratum','更正'],['Retracted Publication','撤稿'],['Expression of Concern','关注声明'],['Review','综述']]){
    const row={types:[type]};
    assert(D.typesOf(row).includes(flag));
    if(flag!=='综述')assert.equal(D.assess(row).priority,'先核对记录');
  }
  const original={types:['Journal Article'],commentCorrectionList:{commentCorrection:[{type:'Erratum in'}]}};
  assert.deepEqual(D.typesOf(original),['原文有更正','正式发表']);
  assert.equal(D.assess(original).priority,'先核对记录');
});
test('three research areas have multiple evidence groups, no ranking by citations',()=>{
  for(let i=0;i<3;i++){
    const item=data.rows.find(r=>D.assess(r).area===i&&D.assess(r).level===3&&!D.isLab(r));
    if(item){
      const g=D.assess({...item,citedByCount:0});
      assert(g.evidence.length>=2);assert(g.evidence.every(m=>m.term&&m.where));
      assert.equal(D.assess({...item,citedByCount:99999}).level,g.level);
    }
  }
  assert.equal(D.assess({title:'',abstractText:''}).level,0);
});
test('public digests are validated against source text, status, model and prompt',()=>{
  let n=0;
  for(const r of data.rows){
    const d=cache[D.identity(r)];
    if(!d||d.abstractHash!==abstractHash(r)||!cached(cache,r,d.model))continue;
    assert.equal(validate(d,r,d.model),d);n++;
    const full=d.promptVersion==='xu-fulltext-1';
    assert.throws(()=>validate({...d,analysisScope:full?'基于摘要':'基于全文'},r,d.model));
    assert.throws(()=>validate({...d,promptVersion:full?'xu-abstract-1':'xu-fulltext-1'},r,d.model));
    if(full){
      assert.equal(d.pmcid,r.pmcid);
      if(r.figureCount)assert.equal(d.figureCount,r.figureCount);
      const refs=[...d.keyFigures.matchAll(/Fig\. (\d+)/g)].map(m=>Number(m[1]));
      assert(new Set(refs).size>=2&&refs.every(i=>i>0&&i<=d.figureCount));
    }
  }
  assert(n>=4);
  const d=cache[anchor.doi];
  assert(cached(cache,anchor,d.model));
  assert(!cached(cache,{...anchor,abstractText:anchor.abstractText+' '},d.model));
  assert(!cached(cache,anchor,d.model+'-other'));
  for(const patch of [{analysisScope:'基于全文'},{limitations:'无'},{relevanceBasis:'相关度 98%'},{titleZh:''},{promptVersion:'stale'},{url:''}]){
    assert.throws(()=>validate({...d,...patch},anchor,d.model));
  }
});
test('no secrets or local annotations in public data or single-file output',()=>{
  const html=read('dist/index.html');
  assert.equal(html,read('../植研集.html'));
  const dataDir=fileURLToPath(new URL('../data/',import.meta.url));
  const workflow='../.github/workflows/plantkit-daily.yml';
  for(const file of ['dist/index.html','../植研集.html',workflow,...readdirSync(dataDir).map(f=>'data/'+f)]){
    let body=read(file);
    if(file===workflow){
      for(const [name,kind] of [['API_KEY','secrets'],['MODEL','vars'],['BASE_URL','vars']]){
        const assignment='OPENAI_'+name+': ${{ '+kind+'.OPENAI_'+name+' }}';
        assert(body.includes(assignment));body=body.replace(assignment,'');
      }
      body=body.replaceAll('"$OPENAI_API_KEY"','').replaceAll('"$OPENAI_MODEL"','');
    }
    assert(!/\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}|gh[pousr]_[a-z0-9]{30,}|github_pat_|BEGIN [A-Z ]*PRIVATE KEY|OPENAI_(?:API_KEY|BASE_URL)|Authorization:\s*Bearer|https?:\/\/[^/\s"<>]+\/v1\/chat\/completions/i.test(body),file);
    if(file!==workflow)assert(!/OPENALEX_API_KEY|[?&]api_key=/i.test(body),file);
    if(file.startsWith('data/'))assert(!/"(?:note|notes|savedAt|reader|password|token|apiKey|api_key|credentials)"\s*:/i.test(body),file);
  }
});

test('Crossref keeps independent online-first filters and relevance budgets',()=>{
  assert.equal(new Set(Object.values(D.crossTiers).flat()).size,20);
  for(const [tier,expected] of Object.entries({A:'2055-0278 1040-4651 1674-2052 2590-3462 0032-0889 0028-646X 0960-7412 1467-7644 0022-0957 0032-0781',B:'0028-0836 0036-8075 0092-8674 2041-1723 1545-9993 2375-2548 0027-8424 0960-9822 2050-084X 2399-3642'})){
    assert.deepEqual(D.crossTiers[tier],expected.split(' '));
    const opts=D.crossParams(tier,data,1);
    for(const issn of expected.split(' '))assert(opts.filter.includes('issn:'+issn));
    assert(opts.filter.includes('from-online-pub-date:'+data.start));
    assert(opts.filter.includes('until-online-pub-date:'+data.end));
    assert.equal(opts.offset,100);
    if(tier==='A'){
      assert.equal(opts.sort,'published-online');assert(!Object.keys(opts).some(k=>k.startsWith('query')));
    }else{
      assert.equal(opts.sort,'relevance');
      assert.match(opts['query.bibliographic'],/plant.*nodulation.*receptor.*peptide.*enzyme.*structure/);
    }
  }
});
test('backfill batches DOIs, keeps source text and recomputes evidence',async()=>{
  const rows=data.rows.filter(r=>r.doi&&r.abstractText).slice(0,26).map(r=>({doi:r.doi,title:r.title,matched:[{level:0}]}));
  const original={...anchor},invalid={doi:'invalid'};
  const calls=[];
  const stats=await D.backfill([...rows,original,invalid],async url=>{
    const u=new URL(url);
    if(u.hostname==='www.ebi.ac.uk')throw Error('unavailable');
    const ids=u.searchParams.get('filter').slice(4).split('|');calls.push(ids.length);
    return {results:ids.map(doi=>({doi:'https://doi.org/'+doi,type:'article',title:anchor.title,
      abstract_inverted_index:{nodulation:[1],legume:[0],transcription:[2]},ids:{pmid:'https://pubmed.ncbi.nlm.nih.gov/'+anchor.pmid,pmcid:anchor.pmcid},
      open_access:{is_oa:true,oa_url:'https://doi.org/'+doi}}))};
  });
  assert.deepEqual(calls,[25,1]);assert.deepEqual(stats,{requested:26,abstracts:26,failed:2});
  assert.deepEqual(original,anchor);assert(!invalid.abstractText);
  for(const r of rows){
    assert.equal(r.abstractText,'legume nodulation transcription');assert(!r.matched);
    assert(D.assess(r).level>=2);assert.equal(r.pmid,anchor.pmid);
    assert.equal(r.isOpenAccess,'Y');assert.equal(r.oaUrl,'https://doi.org/'+r.doi);
  }
  const empty={doi:anchor.doi,title:anchor.title};
  assert.equal((await D.backfill([empty],async()=>{throw Error()})).failed,2);
  assert(!empty.abstractText);
  await D.backfill([empty],async url=>url.includes('ebi.ac.uk')?{resultList:{result:[anchor]}}:{results:[]});
  assert.equal(empty.abstractText,anchor.abstractText);
});
test('title and author matches are candidates, explicit links supersede them',()=>{
  const title=data.rows.find(r=>r.doi===D.anchors[0].doi).title;
  const a={doi:D.anchors[0].doi,title,authorString:'Xu S',flags:['预印本'],pmid:anchor.pmid};
  const b={...a,doi:D.anchors[1].doi,title:title.toUpperCase(),flags:['正式发表']};
  const pair=D.merge([a,b]);assert.equal(pair.length,2);
  assert.deepEqual(pair[0].inferredRelated,[b.doi]);assert.deepEqual(pair[1].inferredRelated,[a.doi]);
  assert(!pair[0].related?.length);
  const explicit=D.merge([{...pair[0],related:[b.doi]},pair[1]]);
  assert(!explicit.some(r=>r.inferredRelated));assert.deepEqual(explicit[1].related,[a.doi]);
  const edited={...b,title:b.title+' revisited'};
  assert(D.merge([a,edited])[0].inferredRelated);
  assert(!D.merge([a,{...edited,authorString:'Li S'}])[0].inferredRelated);
  assert(!D.merge([a,{...b,doi:'unknown'}])[0].inferredRelated);
  assert(!D.merge([{...a,title:'nodulation'},{...b,title:'nodulation'}])[0].inferredRelated);
  assert(!D.merge([a,{...b,flags:['预印本']}])[0].inferredRelated);
});
test('entry filter never substitutes a different date for EDAT',()=>{
  const failed={state:'failed'},row={firstIndexDate:data.end,electronicPublicationDate:data.end};
  assert.equal(D.dateOf(row,'entered'),'');assert(D.entryUnavailable('entered',failed,[row]));
  assert(!D.entryUnavailable('updated',failed,[row]));
  assert(!D.entryUnavailable('entered',{state:'ok'},[row]));
  assert(!D.entryUnavailable('entered',failed,[{pubmedEntryDate:data.end}]));
});
test('digest coverage and integrity for all eligible records in the release',()=>{
  const candidates=digestCandidates(data);
  assert.equal(candidates.filter(r=>D.assess(r).known).length,4);
  for(const r of candidates){
    const d=cache[D.identity(r)];
    // The unattended job may collect new papers without an analysis provider.
    if(process.env.PLANTKIT_ALLOW_PARTIAL_DIGESTS!=='1'||D.assess(r).known){
      assert(d,r.title);validate(d,r,d.model);
    }
    if(!D.assess(r).known){
      assert(!D.assess(r).caution);assert(D.dateOf(r,'updated')<=data.end);
    }
  }
});
