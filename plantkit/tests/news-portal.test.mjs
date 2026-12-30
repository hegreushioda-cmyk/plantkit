import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import '../discovery.js';
import '../calendar.js';
import '../subscriptions.js';
import '../news-core.js';
import '../news.js';
import '../morning.js';

const read=path=>readFileSync(new URL(path,import.meta.url),'utf8');
const discovery=JSON.parse(read('../data/discovery.json'));
const snapshot=JSON.parse(read('../data/news-snapshot.json'));
const digests=JSON.parse(read('../data/news-digests.json'));
const paperDigests=JSON.parse(read('../data/digests.json'));
const N=globalThis.PlantNews,S=globalThis.PlantSubscriptions,D=globalThis.PlantDiscovery,M=globalThis.PlantMorning;
const model=N.build(discovery.rows,snapshot,digests);

function portalHarness(t,{rows=discovery.rows,news=snapshot,editorial=digests,
  now=()=>Date.parse(snapshot.checked+'T08:00:00Z')}={}){
  const view={modal:'',download:null};
  const root={innerHTML:'',children:new Map()};
  const select=(selector,parent=root)=>{
    parent.children??=new Map();
    if(!parent.children.has(selector))parent.children.set(selector,{innerHTML:'',focus(){},setAttribute(){}});
    return parent.children.get(selector);
  };
  const globals={
    newsData:{snapshot:news,digests:editorial},
    frontier:{getAllRows:()=>rows,getSnapshot:()=>({states:{}}),getCompareSelection:()=>[],
      digest:row=>paperDigests[D.identity(row)],
      downloadText:(filename,content)=>{view.download={filename,content};}},
    esc:value=>String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;'),
    icon:()=>'',validURL:url=>url?.startsWith('https://'),window:{toolMarks:{}},readingList:{has:()=>false},
    $:select,$$:()=>[],show:(title,content)=>{view.modal=content;}
  };
  for(const [name,value] of Object.entries(globals)){
    const previous=Object.getOwnPropertyDescriptor(globalThis,name);
    Object.defineProperty(globalThis,name,{value,configurable:true});
    t.after(()=>previous?Object.defineProperty(globalThis,name,previous):delete globalThis[name]);
  }
  t.mock.method(Date,'now',now);
  return {view,root,select};
}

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
  const curated=model.clusters.filter(cluster=>cluster.curated);
  assert.equal(curated.length,4);
  assert.equal(model.clusters.length,digests.clusters.length);
  assert(model.clusters.some(cluster=>!cluster.curated&&cluster.papers.length>=2));
  assert(model.clusters.some(cluster=>!cluster.curated&&cluster.structures.length>=2));
  const spindly=model.items.get('topic:spindly');
  assert.equal(spindly.curated,false);
  assert(spindly.papers.some(paper=>paper.record.doi==='10.1038/s41467-026-79801-1'));
  const crystal=spindly.structures.find(structure=>structure.code==='7Y4I');
  const cryo=spindly.structures.find(structure=>structure.code==='8DTF');
  assert.equal(crystal.paper,'paper:10.1038/s41467-022-35234-0');
  assert.deepEqual([crystal.evidence,crystal.date,crystal.resolution],['exp','2022-12-07',2.85]);
  assert.deepEqual([cryo.evidence,cryo.date,cryo.resolution],['exp','2023-03-08',3.7]);
  assert.equal(cryo.doi,undefined);
  for(const cluster of curated){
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
  assert.equal(model.items.get('pdb:22WN').image,'https://www.ebi.ac.uk/pdbe/static/entry/22wn_assembly_1_chain_front_image-800x800.png');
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

test('portal catalog brings together preprint, publication, institution and PDB evidence',()=>{
  const publication={doi:'10.1234/example',source:'MED',title:'Signal receptors mediate peptide responses',
    firstPublicationDate:'2026-12-21',flags:['正式发表'],
    pdbEntries:[{pdbId:'9ABC',releaseDate:'2026-12-22',method:'EM'}]};
  const preprint={...publication,doi:'10.1234/preprint',source:'PPR',flags:['预印本'],
    pdbEntries:[],publishedDoi:publication.doi};
  const story={id:'news:research',kind:'news',category:'同行动态',status:'机构新闻',title:'机构报道',
    source:'Plant Institute',url:'https://example.org/research',date:'2026-12-22',related:[publication.doi],sourceIds:[]};
  const {items}=N.build([preprint,publication],{items:[story]},{
    items:[{...story,summary:'模型解读示例',analysisScope:'基于公开公告',mode:'b'}]
  });
  const paper=items.get('paper:'+publication.doi);
  assert.deepEqual(new Set(paper.versionLinks.map(link=>link.status)),new Set(['预印本','机构新闻','实验结构']));
  assert.equal(paper.analysis.mode,'A');
  assert.match(paper.summary,/待核实/);
  assert.equal(items.get(story.id).analysis.mode,'b');
});

test('paper source titles and Beijing-date fallback preserve the publication record',t=>{
  const today='2026-12-30';
  const row={doi:'10.1234/advance',title:'Publication before issue assignment',source:'MED',
    journalTitle:'Methods in molecular biology (Clifton, N.J.)',firstPublicationDate:'2027-01-01',
    electronicPublicationDate:'2026-12-29',firstIndexDate:'2026-12-28',flags:['正式发表']};
  const [paper]=N.build([row],{},{},undefined,today).papers;
  assert.equal(paper.date,'2026-12-29');
  assert.equal(paper.record.firstPublicationDate,'2027-01-01');
  assert.equal(N.sourceLabel(paper),'Methods in molecular biology');
  assert.equal(N.sourceLabel({...paper,source:'Microscopy and microanalysis : the official journal of Microscopy Society of America'}),
    'Microscopy and microanalysis');
  const [indexed]=N.build([{...row,electronicPublicationDate:'2027-01-02'}],{},{},undefined,today).papers;
  assert.equal(indexed.date,'2026-12-28');
  assert.equal(indexed.dateKind,'首次收录');
  portalHarness(t);
  assert.match(N.meta(indexed),/首次收录 2026-12-28/);
  assert.match(N.meta(paper),/在线发表 2026-12-29/);
});

test('rolling index-only papers keep their date label in the portal and Markdown',t=>{
  const indexed={id:'paper:10.1234/indexed-only',kind:'paper',category:'科研进展',status:'正式发表',
    doi:'10.1234/indexed-only',title:'Indexed ahead of print metadata',source:'Plant Physiology',
    url:'https://doi.org/10.1234/indexed-only',date:'2026-12-28',firstIndexDate:'2026-12-28'};
  const items=[{...indexed,dateKind:'首次收录'},{...indexed,id:indexed.id+'-inferred',
    doi:indexed.doi+'-inferred',url:indexed.url+'-inferred'}];
  const news={items}, editorial={briefing:{date:'2026-12-30',itemIds:items.map(item=>item.id)}};
  const {root,view}=portalHarness(t,{rows:[],news,editorial});
  const built=N.build([],news,editorial,undefined,'2026-12-30');
  for(const {id} of items){
    const paper=built.items.get(id);
    assert.equal(paper.dateKind,'首次收录',id);
    assert.equal(paper.record.firstPublicationDate,undefined,id);
    assert.match(N.meta(paper),/首次收录 2026-12-28/);
  }
  M.mountEdition(root,{});
  root.onclick({target:{closest:selector=>selector==='[data-mp-edition-export]'?{}:null}});
  assert.equal([...view.download.content.matchAll(/首次收录 2026-12-28/g)].length,2);
});

test('correction notices and directory records retain distinct publication status',t=>{
  const row={doi:'10.1234/portal',source:'MED',title:'Author Correction: Plant signaling',types:['Journal Article'],
    firstPublicationDate:'2026-12-20',flags:['正式发表']};
  const rolling=(id,title,type)=>({id,title,type,kind:'paper',category:'科研进展',status:'正式发表',
    date:'2026-12-20',source:'Test Journal',url:'https://example.org/'+id});
  const {items,papers}=N.build([row,{...row,doi:'10.1234/issue',title:'Issue Information'}],{items:[
    rolling('publisher','Publisher Correction: Plant signaling'),rolling('type','Plant signaling','Corrigendum'),
    rolling('erratum','Erratum: Plant signaling'),rolling('masthead','Plant signaling','Masthead'),
    rolling('toc','Table of Contents'),rolling('issue','Issue Information')
  ]},{});
  assert.equal(papers.length,4);
  for(const id of ['paper:'+row.doi,'publisher','type','erratum'])assert.equal(items.get(id).status,'期刊更正');
  const {view}=portalHarness(t);
  const corrected=model.items.get('paper:10.1038/s41477-024-01836-3');
  assert.equal(corrected.status,'正式发表');
  assert.match(N.meta(corrected),/class="mp-status-text is-unverified">原文有更正/);
  assert.match(N.meta(corrected),/pubmed\.ncbi\.nlm\.nih\.gov\/39609537\/[^>]*>核对更正通知/);
  N.dossier(corrected);
  assert.match(view.modal,/class="mp-dossier"/);
  assert.match(view.modal,/原文有更正/);
  assert.match(view.modal,/核对更正通知/);
});

test('the Agent edition and Markdown preserve the selected topic and every selected item in order',t=>{
  const {root,view}=portalHarness(t);
  const {briefing}=digests, catalog=N.catalog();
  const sectionIds=briefing.sections.flatMap(section=>section.itemIds||[]);
  assert.deepEqual([...sectionIds].sort(),[...briefing.itemIds].sort());
  const selected=sectionIds.map(id=>catalog.editionItems.get(id));
  assert(selected.every(Boolean),'Every Agent choice resolves to a portal or source record');
  assert(selected.some(item=>item.explore));
  const state={};
  const click=attribute=>root.onclick({target:{closest:selector=>selector===attribute?{}:null}});
  M.mountEdition(root,state);
  assert.match(root.innerHTML,/data-mp-edition-order="agent" aria-pressed="true"/);
  assert(root.innerHTML.includes('datetime="'+briefing.date+'"'));
  assert(root.innerHTML.includes(briefing.summary));
  assert(root.innerHTML.includes('跨方向探索'));
  const topic=catalog.items.get(briefing.topicIds[0]);
  assert(root.innerHTML.includes(`class="mp-stream-title" data-mp-detail="${topic.id}">`));
  const pageIds=html=>[...html.matchAll(/<li><button[^>]+data-mp-detail="([^"]+)"/g)].map(match=>match[1]);
  const expectedIds=pageIds(root.innerHTML);
  assert.deepEqual(expectedIds.slice(0,selected.length),selected.map(item=>item.id));
  const verifyMarkdown=()=>{
    click('[data-mp-edition-export]');
    assert.equal(view.download.filename,`PlantKit-科研早报-${briefing.date}.md`);
    const urls=[...view.download.content.matchAll(/^- \[[^\n]+?\]\(<([^>]+)>\)/gm)].map(match=>match[1]);
    const reads=pageIds(root.innerHTML);
    assert.deepEqual(urls,reads.map(id=>catalog.items.get(id).url));
  };
  verifyMarkdown();
  assert(view.download.content.includes(topic.title));
  assert(view.download.content.includes('## 跨方向探索'));
  root.onclick({target:{closest:selector=>selector.includes('data-mp-edition-mode')?
    {dataset:{mpEditionMode:'detail'}}:null}});
  assert.deepEqual(pageIds(root.innerHTML).slice(0,selected.length),selected.map(item=>item.id));
  verifyMarkdown();
  assert(view.download.content.includes(selected[0].summary.split('\n')[0]));
  root.onclick({target:{closest:selector=>selector.includes('data-mp-edition-order')?
    {dataset:{mpEditionOrder:'profile'}}:null}});
  assert.match(root.innerHTML,/data-mp-edition-order="profile" aria-pressed="true"/);
  assert.notDeepEqual(pageIds(root.innerHTML),expectedIds);
  verifyMarkdown();
});

test('early edition deduplicates Agent selections and hides deadlines as soon as they expire',t=>{
  const date='2027-01-06';
  const oxford=snapshot.events.find(event=>event.id==='cal:oxford-funding');
  assert.equal(oxford.start,'2027-01-06T12:00:00Z');
  const tool=snapshot.tools[0];
  const editorial={briefing:{date,summary:'本期选入 2 条资讯。',itemIds:[oxford.id,tool.id],
    sections:[{id:'focus',itemIds:[oxford.id,tool.id]},{id:'explore',itemIds:[oxford.id]}]}};
  let now=Date.parse('2027-01-06T11:00:00Z');
  const {root,view,select}=portalHarness(t,{rows:[],news:{events:[oxford],tools:[tool]},editorial,now:()=>now});
  const exportSelector='[data-mp-edition-export]';
  const focusExport=t.mock.method(select(exportSelector),'focus');
  const clickExport=()=>root.onclick({target:{closest:selector=>selector===exportSelector?{}:null}});
  const mountAndExport=(editionOrder,editionMode)=>{
    M.mountEdition(root,{editionDate:date,editionOrder,editionMode});
    clickExport();
    return [root.innerHTML,view.download.content];
  };
  const occurrences=(content,title)=>content.split(title).length-1;
  for(const content of mountAndExport('agent','quick')){
    assert.equal(occurrences(content,oxford.title),1);
    assert.equal(occurrences(content,tool.title),1);
    assert(content.includes(editorial.briefing.summary));
  }
  for(const order of ['agent','profile']){
    for(const mode of ['quick','detail']){
      const combination=`${order}/${mode}`;
      now=Date.parse('2027-01-06T11:59:59.999Z');
      M.mountEdition(root,{editionDate:date,editionOrder:order,editionMode:mode});
      assert.equal(occurrences(root.innerHTML,oxford.title),1,combination);
      now=Date.parse('2027-01-06T12:01:00.000Z');
      view.download=null;
      focusExport.mock.resetCalls();
      clickExport();
      assert.equal(focusExport.mock.callCount(),1,combination);
      assert.equal(view.download?.filename,`PlantKit-科研早报-${date}.md`,combination);
      for(const content of [root.innerHTML,view.download.content]){
        assert.equal(occurrences(content,oxford.title),0,combination);
        if(order==='agent')assert.match(content,/本期选入 1 条资讯（已自动隐藏 1 条已截止机会）/);
      }
    }
  }
});

test('homepage admissions exclude placeholder topics and incomplete readings',t=>{
  const repeated='A repeated synthetic English title about plant biology';
  const focus='门户测试方向';
  const wrong={doi:'10.1234/pseudo',title:repeated,authorString:'Smith AB',flags:['正式发表'],
    source:'MED',firstPublicationDate:snapshot.checked,journalTitle:'Test Journal'};
  const paper={...wrong,doi:'10.1234/identity',title:'A verified synthetic English title about plant biology',
    identities:[{name:'Smith AB',institution:'植物研究所'}]};
  const partial={...wrong,doi:'10.1234/partial',title:'Another synthetic English title about plant biology',authorString:''};
  const title=`正式发表 · 植物信号传递｜${repeated}`;
  const findings={summary:'受体通过小肽信号调节根系响应。',why:'可用受体突变体核对根系信号传递。',directions:[focus]};
  const editorial={...digests,papers:{...digests.papers,[wrong.doi]:{title,affiliation:'植物研究所',...findings},
    [paper.doi]:{title:'受体调节根系对小肽信号的响应',...findings},
    [partial.doi]:{title:'小肽增强根系生长响应',affiliation:'植物研究所',...findings}}};
  const {root,select,view}=portalHarness(t,{rows:[...discovery.rows,wrong,paper,partial],editorial});
  const catalog=N.catalog();
  M.mountPortal(root,{});
  const leads=select('.mp-lead').innerHTML;
  const included=[...leads.matchAll(/data-mp-cluster="([^"]+)"/g)].map(([,id])=>catalog.items.get(id));
  assert(included.length>0&&included.length<=6);
  assert.match(leads,/data-mp-cluster="[^"]+"\s+aria-pressed="true"/);
  const selected=leads.match(/data-mp-cluster="([^"]+)"\s+aria-pressed="true"/)[1];
  const freshDate=cluster=>[cluster.date,...[...cluster.papers,...cluster.structures,...cluster.stories]
    .map(item=>item.date||item.modelDate)].filter(date=>date&&date<=snapshot.checked).sort().at(-1);
  assert.equal(selected,included[0].id);
  assert.equal(freshDate(included[0]),included.map(freshDate).sort().at(-1));
  assert(!included.some(cluster=>cluster.id==='topic:screw'));
  assert(catalog.clusters.some(cluster=>cluster.id==='topic:screw'));
  for(const cluster of included){
    assert(cluster.papers.length>=2&&cluster.structures.length>=1);
    assert.doesNotMatch(cluster.title,/^关联研究/);
    assert.doesNotMatch(cluster.summary+' '+cluster.why,/已收录\s*\d+\s*条来源记录.*共同结论待核实/);
  }
  const reads=select('#mpReads').innerHTML;
  const includedPapers=[...reads.matchAll(/class="mp-read-title-btn" data-mp-detail="([^"]+)"/g)].map(([,id])=>catalog.items.get(id));
  assert(includedPapers.length>0&&includedPapers.length<=5);
  for(const item of includedPapers){
    assert.match(item.title,/[\u3400-\u9fff]/);
    assert(item.record.authorString&&(item.affiliation||item.analysis?.mode==='b'));
    assert(item.summary&&item.why);
    assert(!item.title.includes(item.en));
    assert(![wrong.doi,partial.doi].includes(item.record.doi));
  }
  assert.equal(catalog.items.get('paper:'+paper.doi).affiliation,'植物研究所');
  M.mountPortal(root,{focus});
  const focused=[...select('#mpReads').innerHTML.matchAll(/class="mp-read-title-btn" data-mp-detail="([^"]+)"/g)].map(([,id])=>id);
  assert.deepEqual(focused,['paper:'+paper.doi]);
  const wrongItem=catalog.items.get('paper:'+wrong.doi);
  N.dossier(wrongItem);
  assert.doesNotMatch(view.modal,/class="mp-dossier-en"/);
  N.mount(root,{q:repeated});
  const stream=select('.mp-stream').innerHTML;
  assert.equal(stream.replace(/<[^>]*>/g,'').split(repeated).length-1,1);
  assert.doesNotMatch(stream,/class="mp-read-en"/);

  t.mock.method(Date,'now',()=>Date.parse('2027-02-15T08:00:00Z'));
  M.mountPortal(root,{});
  assert.doesNotMatch(select('.mp-lead').innerHTML,/data-mp-cluster=/);
  assert.match(select('.mp-lead').innerHTML,/暂无证据完整的头条专题/);
});

test('research and peer wires stay recent while the AI tab retains its tool archive',t=>{
  const stories=['2026-09-30','2026-12-11','2026-12-29','2026-12-30'].map(date=>({
    id:'news:wire-'+date,date,category:'同行动态',status:'机构新闻',title:'课题组动态',
    source:'Plant Institute',url:'https://example.org/wire/'+date
  }));
  const {root,select}=portalHarness(t,{news:{...snapshot,stories:[...snapshot.stories,...stories]}});
  for(const wire of ['科研进展','同行动态','AI 科研']){
    M.mountPortal(root,{wire});
    const list=select('.mp-wire-content').innerHTML;
    if(wire==='AI 科研'){
      assert.match(list,/Zotero/);
      assert([...list.matchAll(/class="mp-wire-item"/g)].length>=5);
      continue;
    }
    const dates=[...list.matchAll(/class="mp-wire-date">([^<]+)</g)].map(([,date])=>date);
    assert(dates.length>0);
    assert.deepEqual(dates,[...dates].sort().reverse());
    for(const date of dates){
      const age=(Date.parse(snapshot.checked)-Date.parse(date))/86400000;
      assert(age>=0&&age<=(dates.length===8&&wire==='科研进展'?14:21),date);
    }
  }
});

test('recent recommendations respond to the three direction presets and recency weight',t=>{
  const preferences=S.preferences();
  const followed=[{kind:'direction',name:'生物固氮'},{kind:'keyword',name:'SCREW'}];
  for(const entity of followed)assert(S.addFollow(entity));
  t.after(()=>{
    S.setPreferences(preferences);
    for(const entity of followed)S.removeFollow(S.entityKey(entity));
  });
  const {root,select}=portalHarness(t);
  const ids=()=>[...select('#mpReads').innerHTML.matchAll(/class="mp-read-title-btn" data-mp-detail="([^"]+)"/g)]
    .map(([,id])=>id);
  const presets=[];
  const editions=[];
  for(const directions of [S.directions.slice(1,3),S.directions.slice(3,5),S.directions.slice(7)]){
    S.setPreferences({directions});
    M.mountPortal(root,{});
    const papers=ids();
    assert.equal(papers.length,5);
    for(const earlier of presets)assert(earlier.filter(id=>!papers.includes(id)).length>=2,
      JSON.stringify({directions,earlier,papers}));
    presets.push(papers);
    M.mountEdition(root,{editionOrder:'profile',editionMode:'detail'});
    const editionBlock=root.innerHTML.match(/class="mp-edition-block"[\s\S]*?<\/section>/)?.[0]||'';
    const paperIds=[...editionBlock.matchAll(/data-mp-detail="([^"]+)"/g)].map(([,id])=>id);
    assert(paperIds.length>=3);
    for(const earlier of editions)assert(earlier.filter(id=>!paperIds.includes(id)).length>=2);
    editions.push(paperIds);
  }
  for(const entity of followed){
    M.mountPortal(root,{peer:S.entityKey(entity)});
    assert(select('#mpPeers').innerHTML.includes(`class="mp-peer-entity">${entity.name}</b>`));
  }
  S.setPreferences({weights:[0,0,0,100,0]});
  M.mountPortal(root,{});
  assert.notEqual(ids()[0],presets.at(-1)[0]);
});

test('rolling Mode B papers keep source evidence and can appear without affiliation',t=>{
  const paper={id:'paper:10.1234/rolling',kind:'paper',category:'科研进展',status:'正式发表',
    doi:'10.1234/rolling',title:'Peptide signaling in plant roots',source:'Plant Physiology',
    url:'https://doi.org/10.1234/rolling',date:snapshot.checked};
  const analysis={mode:'b',title:'植物根系小肽信号的传递机制',summary:'小肽改变了根系发育。',why:'可比较根系突变体的表型。',
    authorString:'Lee AB',abstractText:'Peptide responses alter plant root development.'};
  const editorial={items:[{...paper,...analysis,originalTitle:paper.title}]};
  const {root,select}=portalHarness(t,{rows:[],news:{items:[paper]},editorial});
  const item=N.catalog().items.get(paper.id);
  assert.equal(item.analysis.mode,'b');
  assert.equal(item.record.abstractText,analysis.abstractText);
  assert.equal(item.record.authorString,analysis.authorString);
  assert.equal(item.affiliation,undefined);
  M.mountPortal(root,{});
  assert.match(select('#mpReads').innerHTML,/class="mp-read-authors">Lee AB<\/p>/);
});

test('home isolates older lab papers and the dedicated tracker displays all seven representative papers',t=>{
  const lab=S.following().find(entity=>entity.orcid==='0000-0002-9894-1735');
  const records=discovery.rows.filter(D.isLab);
  assert.equal(records.length,7);
  const {root,select}=portalHarness(t);
  M.mountPortal(root,{});
  assert.match(select('#mpPeers').innerHTML,/data-mp-peer="ownLab"/);
  const reads=[...select('#mpReads').innerHTML.matchAll(/class="mp-read-title-btn" data-mp-detail="([^"]+)"/g)]
    .map(([,id])=>N.catalog().items.get(id));
  assert.equal(reads.length,5);
  for(const paper of reads){
    const age=(Date.parse(snapshot.checked)-Date.parse(paper.date))/86400000;
    assert(age>=0&&age<=30,paper.date);
    assert(!S.matchOwnLab(paper)||age<=7,paper.title);
  }
  M.mountPortal(root,{peer:'ownLab'});
  const peers=select('#mpPeers').innerHTML;
  assert.match(peers,/data-mp-peer="ownLab"\s+aria-pressed="true"/);
  for(const row of records){
    const paper=model.items.get('paper:'+D.identity(row));
    assert(paper,row.title);
    assert(N.peerMatches(paper).some(match=>match.entity.name===lab.name&&match.reason.includes('ORCID')),row.title);
    assert(peers.includes(`data-mp-detail="${paper.id}"`),row.title);
  }
  const [ambiguous]=N.build([{doi:'10.1234/unverified',source:'MED',title:'A study of plant biology',
    firstPublicationDate:'2026-12-20',authorString:'Shutong Xu',identities:[{name:'Shutong Xu'}]}],{},{}).papers;
  assert(!N.peerMatches(ambiguous).some(match=>match.entity.name===lab.name));
});

test('stale sources warn in the masthead, and offline rolling counts appear in both locations',t=>{
  const news={...snapshot,sources:[{id:'stale-example',name:'Sample',state:'stale'}],
    totalRollingCount:481,embeddedRollingCount:336};
  const {root,select,view}=portalHarness(t,{news});
  M.mountPortal(root,{});
  assert.match(root.innerHTML,/class="mp-health-dot is-warn"/);
  N.health();
  assert.match(view.modal,/历史快照回退/);
  assert.match(view.modal,/本页离线收录 336 \/ 481 条滚动资讯/);
  N.mount(root,{});
  assert.match(select('.mp-stream-count').textContent,/本页离线收录 336 \/ 481 条滚动资讯/);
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

test('recommendations match journal aliases and incorporate local reading signals',t=>{
  const prefs=S.preferences();
  const [plant,other]=['Nat Plants','New Phytologist'].map((source,i)=>({
    id:String(i),title:'Candidate '+i,source,kind:'paper',category:'科研进展',status:'正式发表',date:'2026-12-29'
  }));
  t.mock.method(S,'deriveLocalSignals',()=>({journals:[{label:'New Phytol',count:3}],directions:[],keywords:[]}));
  try{
    S.setPreferences({journals:['Nature Plants'],weights:[0,100,0,0,0]});
    assert.deepEqual(N.recommend([other,plant]).map(({item})=>item),[plant,other]);
    S.setPreferences({journals:[]});
    assert.deepEqual(N.recommend([plant,other]).map(({item})=>item),[other,plant]);
  }finally{
    S.setPreferences(prefs);
  }
});

test('fresh collection can link a paper to a PDB ID before it has a release date',()=>{
  const paper={...snapshot.papers.find(item=>item.doi==='10.1126/science.aei5238'),pdbEntries:[{pdbId:'47TP'}]};
  const {items}=N.build([paper],{},digests);
  assert(items.has('paper:'+paper.doi));
  assert(!items.has('pdb:47TP'));
});

test('public news data stay flat and both delivery files are byte-identical within budget',()=>{
  const html=read('../dist/index.html');
  assert(Buffer.byteLength(html)<=2.45*1024*1024);
  assert.deepEqual(readFileSync(new URL('../dist/index.html',import.meta.url)),
    readFileSync(new URL('../../植研集.html',import.meta.url)));
  const embedded=html.match(/^const discoveryData=(\{[^\r\n]*\});\r?\nconst newsData=(\{[^\r\n]*\});/m);
  assert(embedded,'Both JSON payloads are embedded in the finished HTML');
  const discoveryData=JSON.parse(embedded[1]), newsData=JSON.parse(embedded[2]);
  const {items,records}=JSON.parse(gunzipSync(Buffer.from(newsData.packed,'base64')).toString('utf8'));
  assert.equal(items.length,newsData.snapshot.embeddedRollingCount);
  assert(newsData.snapshot.embeddedRollingCount<=newsData.snapshot.totalRollingCount);
  const embeddedIds=new Set(items.map(item=>item.id));
  for(const item of snapshot.items.filter(row=>row.curated===true||row.verified===true||row.mode==='curated'||
    row.status==='人工核验'||row.verification?.includes?.('人工核验'))){
    assert(embeddedIds.has(item.id),`Embedded rolling baseline record ${item.id} is retained`);
  }
  const embeddedModel=N.build(discoveryData.snapshot.rows,{...newsData.snapshot,items},{...newsData.digests,records});
  const {briefing}=newsData.digests;
  for(const id of [...briefing.itemIds,...briefing.sections.flatMap(section=>section.itemIds||[])]){
    assert(embeddedModel.editionItems.get(id)?.url,`Embedded edition item ${id} resolves`);
  }
  for(const id of new Set([...briefing.topicIds,...briefing.sections.flatMap(section=>section.topicIds||[])])){
    const topic=embeddedModel.items.get(id);
    assert.equal(topic?.kind,'cluster',id);
    const spec=newsData.digests.clusters.find(cluster=>cluster.id===id);
    for(const [refs,links] of [[spec.papers,topic.papers],[spec.structures,topic.structures]]){
      for(const ref of refs||[]){
        assert(links.some(item=>item.url&&[item.id,item.doi,item.code,item.record?.doi,
          item.record?.pmid&&'pmid:'+item.record.pmid].includes(ref)),`Embedded topic ${id} resolves ${ref}`);
      }
    }
  }
  for(const group of ['events','stories','tools','papers','structures']){
    assert.deepEqual(newsData.snapshot[group],snapshot[group],`Embedded manual baseline ${group}`);
    for(const row of snapshot[group]){
      const id=group==='papers'?'paper:'+D.identity(row):group==='structures'?
        (row.evidence==='pred'?'model:':'pdb:')+(row.pdbId||row.code):row.id;
      assert(embeddedModel.items.get(id)?.url,`Embedded baseline record ${id} resolves`);
    }
  }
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
