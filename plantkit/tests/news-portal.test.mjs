import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import '../discovery.js';
import '../calendar.js';
import '../subscriptions.js';
import '../news.js';

const read=path=>readFileSync(new URL(path,import.meta.url),'utf8');
const discovery=JSON.parse(read('../data/discovery.json'));
const snapshot=JSON.parse(read('../data/news-snapshot.json'));
const digests=JSON.parse(read('../data/news-digests.json'));
const N=globalThis.PlantNews,S=globalThis.PlantSubscriptions;
const model=N.build(discovery.rows,snapshot,digests);

test('single router retains portal entry points and existing hashes',()=>{
  const page=read('../page.html'),desk=read('../desk.js');
  for(const name of ['portal','morning','news','subscriptions','home','papers','protein','tools','manual','notes','reader']){
    assert(page.includes('id="'+name+'Page"'));
    assert.match(desk,new RegExp(name+":'#(?:read|"+name+")'"));
  }
  assert.match(desk,/if\(page==='home'\)drawFeed\(\)/);
  assert.match(desk,/hash\?'home':'portal'/);
  assert.match(desk,/document\.body\.dataset\.start==='tools'/);
  assert.match(desk,/popstate/);
  assert.match(desk,/trackSeen:!portalPages\.has/);
});

test('contextual aliases and identity disambiguation',()=>{
  for(const [term,value] of [['CTNIP','SCREW1 peptide in Arabidopsis'],['NUT','the HSL3 receptor'],
    ['HSL3','NUT receptor in plants'],['BAK1','SERK3'],['SERK3','ELG receptor kinase'],['SPY','SPINDLY'],
    ['SPINDLY','SPY glycosyltransferase'],['华农','Huazhong Agricultural University']]){
    assert(S.matches(value,term),term);
  }
  for(const value of ['tighten the screw','nut and bolt','Screwdriver plant','a plant nursery uses a nut','NUTRIENT'])
    assert(!S.matches(value,value.toLowerCase().includes('screw')?'CTNIP':'HSL3'),value);
  assert(S.validOrcid('0000-0002-9894-1735'));
  assert(!S.validOrcid('0000-0002-9894-1736'));
  const entity=S.following()[0];
  const scholar={name:'徐曙彤',institution:'Huazhong Agricultural University',orcid:'0000-0002-9894-1735'};
  assert.equal(S.matchEntity(entity,[scholar]),'ORCID 与机构核验');
  assert.equal(S.matchEntity(entity,[{...scholar,orcid:'0000-0002-9406-4096'}]),'');
  assert.equal(S.matchEntity(entity,[{...scholar,orcid:'',institution:'Unrelated University'}]),'');
  assert.equal(S.matchEntity(entity,[{...scholar,orcid:''}]),'姓名与机构匹配');
  assert.deepEqual(S.normalizedWeights(S.preferences().weights),[.35,.20,.20,.15,.10]);
});

test('clusters resolve source records and maintain publication and structure evidence',()=>{
  assert.equal(model.clusters.length,4);
  for(const cluster of model.clusters){
    assert(cluster.papers.length>=2);
    assert(cluster.structures.length>=2);
    assert(digests.projections[cluster.plate.code]?.length);
    assert.equal(new URL(cluster.url).protocol,'https:');
  }
  const screw=model.items.get('topic:screw');
  assert.equal(screw.papers.length,3);
  assert(screw.papers.every(p=>p.status==='正式发表'));
  assert.equal(model.items.get('pdb:22WN').evidence,'exp');
  const uncited={source:'PDB',id:'9TAE',title:'SOG1 NAC domain in complex with 31 bp operator and megabody',
    pdbEntries:[{pdbId:'9TAE',method:'EM',resolution:3.12,releaseDate:'2026-12-02'}]};
  assert.equal(N.build([uncited],{},{}).items.get('pdb:9TAE').status,'待发表结构');
  assert.match(model.items.get('pdb:22WN').preview,/rcsb\.org\/3d-view\/22WN/);
  const predicted=model.items.get('model:AF-Q9M7K4-F1');
  assert.equal(predicted.evidence,'pred');
  assert.equal(predicted.status,'预测模型');
  assert.equal(predicted.resolution,undefined);
  assert.match(predicted.url,/alphafold\.ebi\.ac\.uk/);
  const preprint={doi:'10.64898/2026.12.09.772550',source:'PPR',title:'Expanding the RHT1 allelic series provides tailored dwarfing variation for wheat improvement',
    firstPublicationDate:'2026-12-15',flags:['预印本']};
  assert.equal(N.build([preprint],{},{}).papers[0].status,'预印本');
  assert.equal(model.items.get('paper:10.1111/nph.18913').status,'编辑评论');
  assert.equal(new Set(model.papers.map(item=>item.id)).size,model.papers.length);
});

test('preferences retain an exploration slot outside the dominant direction',()=>{
  const preferred=S.directions[0],adjacent=S.directions.at(-1);
  const rows=Array.from({length:7},(_,i)=>({id:String(i),title:'Paper '+i,kind:'paper',category:'科研进展',
    status:'正式发表',date:'2026-12-29',directions:[i===6?adjacent:preferred]}));
  const ranked=N.recommend(rows,{now:Date.parse('2026-12-30')});
  assert.equal(ranked.length,5);
  assert(ranked.at(-1).explore);
  assert.equal(ranked.at(-1).item.directions[0],adjacent);
});

test('fresh collection can link a paper to a PDB ID before it has a release date',()=>{
  const paper={...snapshot.papers.find(item=>item.doi==='10.1126/science.aei5238'),pdbEntries:[{pdbId:'47TP'}]};
  const {items}=N.build([paper],{},digests);
  assert(items.has('paper:'+paper.doi));
  assert(!items.has('pdb:47TP'));
});

test('public news data stay flat and both delivery files are byte-identical within budget',()=>{
  const html=read('../dist/index.html');
  assert(Buffer.byteLength(html)<=2.2*1024*1024);
  assert.deepEqual(readFileSync(new URL('../dist/index.html',import.meta.url)),
    readFileSync(new URL('../../植研集.html',import.meta.url)));
  assert.match(html,/const discoveryData=\{[^\r\n]*\};\r?\nconst newsData=\{[^\r\n]*\};/);
  assert(readdirSync(new URL('../data/',import.meta.url),{withFileTypes:true}).every(entry=>entry.isFile()));
  for(const name of ['news-snapshot.json','news-digests.json']){
    const text=read('../data/'+name);
    assert.doesNotMatch(text,/"(?:note|notes|savedAt|reader|password|token|apiKey|api_key|credentials)"\s*:/i);
    assert.doesNotMatch(text,/<\/?[a-z!?][^>]*>|\bsk-(?:proj-)?[a-z\d_-]{20,}|BEGIN [A-Z ]*PRIVATE KEY/i);
  }
  for(const item of model.items.values()){
    assert(/^https:\/\//.test(item.url),item.id);
    assert.match(item.date||item.modelDate,/^\d{4}-\d{2}-\d{2}$/);
  }
});
