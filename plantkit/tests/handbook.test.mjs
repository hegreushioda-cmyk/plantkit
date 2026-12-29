import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const read = name => readFileSync(new URL('../' + name, import.meta.url), 'utf8');
const data = JSON.parse(read('handbook/chapters.json'));
const code = ['marks.js','catalog.js','handbook/manual.js'].map(read).join('\n');
const {manual, tools} = vm.runInNewContext(code+'\n({manual:PlantManual,tools})', {
  window:{}, handbookData:data
});

test('each built-in card has one numbered chapter and a matching destination', () => {
  const ids = data.groups.flatMap(g => g.ids);
  assert.equal(ids.length,24);
  assert.equal(new Set(ids).size,ids.length);
  assert.deepEqual(ids.toSorted(),Object.keys(data.entries).sort());
  assert.deepEqual(ids.toSorted(),Array.from(tools,t=>t.id).sort());
  assert.deepEqual(ids,Array.from(manual.catalog,t=>t.id));
  const routes={paper:'#papers',structure:'#structure',notes:'#notes'};
  ids.forEach((id,i)=>{
    const chapter=manual.chapter(id);
    assert.equal(chapter.no,String(i+1).padStart(2,'0'));
    assert.equal(chapter.tool,tools.find(t=>t.id===id));
    assert.match(manual.mark(id),/<svg\b/);
    assert.equal(manual.openURL(chapter),chapter.tool.url||data.web+routes[id]);
    assert.equal(chapter.kind==='站内',!chapter.tool.url);
    assert.ok(chapter.alternative.trim());
    assert.ok(chapter.related.length>=2);
    for(const other of chapter.related){
      assert.notEqual(other,id);
      assert.ok(manual.chapter(other),id+' → '+other);
    }
  });
});

test('every tutorial and topic includes a worked example, checks and annotated sources', () => {
  assert.equal(manual.allPages.length,34);
  for(const [i,p] of manual.allPages.entries()){
    assert.equal(p.page,i+3);
    assert.equal(manual.validKey(p.key),p.key);
    assert.equal(manual.subpages(p.ch)[p.index],p);
    for(const field of ['title','why','example','deliver','caution']){
      assert.ok(p[field]?.trim(),p.key+' '+field);
    }
    assert.ok(p.steps.length>=3,p.key);
    for(const [title,body] of p.steps)assert.ok(title && body,p.key);
    assert.ok(p.refs.length>=2,p.key);
    if(p.demo){
      assert.ok(p.demo[0]);
      assert.equal(new URL(p.demo[1]).protocol,'https:');
    }
    for(const [label,url,annotation] of p.refs){
      assert.ok(label && annotation,p.key);
      const source=new URL(url);
      assert.equal(source.protocol,'https:');
      assert.equal(source.username+source.password,'');
    }
    const refs=manual.resourceList(p);
    assert.equal((refs.match(/rel="noopener noreferrer"/g)||[]).length,p.refs.length);
  }
  for(const key of ['unknown','zotero/999','../','__proto__','pymol/1/2'])assert.equal(manual.validKey(key),'');
  assert.equal(manual.str('<tag>&"'), '&lt;tag&gt;&amp;&quot;');
});

test('search connects tool cards to the best matching lesson and accepts printed section numbers', () => {
  for(const [term,key] of [
    ['Zotero','zotero'],['去重','zotero/1'],['Zotero去重','zotero/1'],
    ['PDF 批注','zotero/2'],['Word 引用','zotero/3'],['迁移文献库','zotero/4'],
    ['第 4 章','zotero'],['０４．３','zotero/3'],['第 23.2 节','pymol/2'],
    ['get_view','pymol/2'],['输出图片','pymol/3'],['FIRST_IDATE','paper/1'],
    ['PDB','pdb'],['RAP-DB','rice'],['PyMoL','pymol']
  ]){
    assert.equal(manual.search(term)[0]?.key,key,term);
    assert.equal(manual.search(term,{cards:true})[0]?.key,key,term);
  }
  assert.equal(manual.search('not-a-real-chapter').length,0);
  assert.ok(manual.search('39511418').some(p=>p.key==='pubmed'));
  for(const p of manual.allPages)assert.equal(manual.search(p.no)[0].key,p.key);
});

test('paired searches use identical scopes and change only the first-date field', () => {
  const [a,b]=data.entries.paper.more[0].refs.map(row=>new URL(row[1]));
  assert.equal(a.origin+a.pathname,data.web);
  assert.match(a.hash,/^#papers\?/);
  assert.match(a.hash,/FIRST_IDATE/);
  assert.equal(a.href.replace('FIRST_IDATE','FIRST_PDATE'),b.href);
  const options=new URLSearchParams(a.hash.split('?')[1]);
  assert.equal(options.get('text'),data.entries.paper.more[0].example);
  assert.equal(options.get('year'),'');
});

test('Pages includes the same PDF and practice archive as the handbook sources', () => {
  for(const [file,signature] of [['handbook.pdf','%PDF-'],['pymol-8wec.zip','PK\x03\x04']]){
    const built=readFileSync(new URL('../dist/'+file,import.meta.url));
    assert.equal(built.toString('ascii',0,signature.length),signature);
    assert.deepEqual(built,readFileSync(new URL('../handbook/'+file,import.meta.url)));
  }
});

test('the app and the offline handbook embed identical content, icons and the rendered example', () => {
  const webp=readFileSync(new URL('../handbook/8wec.webp',import.meta.url));
  assert.equal(webp.toString('ascii',8,12),'WEBP');
  const figure='data:image/webp;base64,'+webp.toString('base64');
  for(const name of ['index','handbook']){
    const html=read('dist/'+name+'.html');
    assert.match(html,/<link rel="icon" href="data:image\/svg\+xml,/);
    if(name==='handbook')assert.ok(html.includes('href="'+data.web+'handbook.pdf"'));
    assert.ok(html.includes('const handbookData='+JSON.stringify({...data,figure}).replaceAll('<','\\u003c')+';'));
    assert.ok(html.includes(read('handbook/manual.js')));
    assert.ok(html.includes(read('handbook/manual.css')));
    assert.doesNotMatch(html,/<script\b[^>]*\bsrc=/i);
    assert.equal(html.includes('function makeHandbookPages()'),name==='handbook');
    assert.equal(html.includes('const discoveryData='),name==='index');
  }
  assert.equal(manual.allPages.filter(manual.diagram).length,1);
  assert.equal(manual.allPages.find(manual.diagram).key,'pymol/2');
});
