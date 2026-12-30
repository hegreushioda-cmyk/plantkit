import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import vm from 'node:vm';

const read = name => readFileSync(new URL('../' + name, import.meta.url), 'utf8');
const data = JSON.parse(read('handbook/chapters.json'));
const media = JSON.parse(read('handbook/screens.json'));
const code = ['marks.js','catalog.js','handbook/screens.js','handbook/manual.js'].map(read).join('\n');
const {manual, tools} = vm.runInNewContext(code+'\n({manual:PlantManual,tools})', {
  window:{}, handbookData:data,handbookScreens:media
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
    assert.equal(p.page,i*2+3);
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

test('PyMOL lessons expose a copyable command and visible result check for every step', () => {
  const lessons=manual.allPages.filter(p=>p.ch.id==='pymol');
  assert.equal(lessons.length,4);
  for(const p of lessons){
    assert.deepEqual(Array.from(p.frames,f=>f.step),Array.from(p.steps,(_,i)=>i+1),p.key+' diagram for each step');
    for(const step of p.steps){
      assert.ok(step[2]?.trim(),p.key+' command');
      assert.ok(step[3]?.trim(),p.key+' result');
      assert.doesNotMatch(step[2],/^get_names\b/m,'get_names requires the Python API');
    }
    const html=manual.steps(p,true);
    assert.doesNotMatch([p.title,p.why,p.deliver,p.caution,html].join(' '),/\?{2,}|�/);
    assert.equal((html.match(/看到什么/g)||[]).length,p.steps.length);
    assert.equal((html.match(/hm-step-code/g)||[]).length,p.steps.length,p.key+' command blocks');
    assert.equal((html.match(/hm-step-result/g)||[]).length,p.steps.length,p.key+' result blocks');
    assert.equal((html.match(/data-hm-copy/g)||[]).length,p.steps.length,p.key+' copy buttons');
  }
});

test('script preview contains only the chapter script, and the final step invokes it once',()=>{
  const p=manual.allPages.find(p=>p.key==='pymol/3');
  const script=p.ch.more.map(section=>section.example).join('\n')+'\n';
  const html=manual.steps(p,true,true);
  assert.ok(html.includes('<code>'+script+'</code>'));
  assert.equal(p.steps[p.scriptStep][2],'@overview.pml');
  assert.equal((html.match(/<li tabindex="-1" hidden>/g)||[]).length,p.steps.length-1);
  assert.doesNotMatch(html,/data-show-frame/);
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
  const [first,second]=media.pages['paper/1'];
  assert.equal(first.copy,options.get('text'));
  assert.equal(second.copy,first.copy.replace('FIRST_IDATE','FIRST_PDATE'));
  assert.equal(media.sources[first.source].url,a.href);
  assert.equal(media.sources[second.source].url,b.href);
  assert.equal(options.get('year'),'');
});

test('every annotated screen points to an existing step and a credited source',()=>{
  assert.deepEqual(Object.keys(media.pages),Array.from(manual.allPages,p=>p.key));
  const images=new Set(),sources=new Set(),refs=new Set();
  let count=0;
  for(const p of manual.allPages){
    for(const ref of p.refs)refs.add(ref[1]);
    assert.ok((p.ch.id==='pymol'?[4]:[2,3]).includes(p.frames.length),p.key);
    const links=manual.steps(p,true);
    assert.doesNotMatch(manual.steps(p),/<button/);
    if(p.frames.some(f=>f.copy))assert.equal(p.frames[0].copy,p.example);
    for(const [i,f] of p.frames.entries()){
      const key=p.key+' '+f.image;
      assert.ok(f.title.trim()&&f.hint.trim()&&p.steps[f.step-1],key);
      assert.ok(links.includes('data-show-frame="'+i+'"'),key);
      if(p.frames[0].copy)assert.ok(f.copy.trim(),key);
      const [l,t,w,h]=f.box;
      assert.ok(l>=0&&t>=0&&w>0&&h>0&&l+w<=100&&t+h<=100,key);
      const src=media.sources[f.source],u=new URL(src.url);
      assert.equal(u.protocol,'https:',key);
      assert.equal(u.username+u.password,'',key);
      assert.ok(src.label.trim(),key);
      if(src.license)assert.match(manual.screens.credit(f),/creativecommons\.org\/licenses\/by(-sa)?\/4\.0/);
      images.add(f.image);sources.add(f.source);count++;
    }
  }
  assert.deepEqual([...images].sort(),Object.keys(media.sizes).sort());
  assert.deepEqual([...sources].sort(),Object.keys(media.sources).sort());
  assert.equal(manual.screens.count,count);
  assert.equal(manual.validKey('resources'),'resources');
  assert.equal(manual.referenceCount,refs.size);
  for(const key of sources)refs.add(media.sources[key].url);
  assert.equal(manual.sourceCount,refs.size);
});

test('the desk bundles previews and ships the same full images as the offline reader',()=>{
  const folders=['screens','previews'];
  const names=Object.keys(media.sizes).sort();
  for(const dir of folders)assert.deepEqual(
    readdirSync(new URL('../handbook/'+dir+'/',import.meta.url)).sort(),names.map(k=>k+'.webp').sort());
  const bytes=name=>readFileSync(new URL('../'+name,import.meta.url));
  for(const [book,inline] of [['index',false],['handbook',true]]){
    const html=read('dist/'+book+'.html');
    const bundle=JSON.parse(html.match(/^const handbookScreens=(.+);$/m)[1]);
    assert.equal(bundle.inline,inline);
    assert.deepEqual(bundle.pages,media.pages);
    assert.deepEqual(bundle.sources,media.sources);
    assert.deepEqual(Object.keys(bundle.images).sort(),names);
    for(const name of names){
      const file=name+'.webp',full=bytes('handbook/screens/'+file);
      assert.deepEqual(bytes('dist/screens/'+file),full);
      const buffer=inline?full:bytes('handbook/previews/'+file);
      assert.equal(bundle.images[name],'data:image/webp;base64,'+buffer.toString('base64'),file);
      assert.equal(buffer.toString('ascii',8,16),'WEBPVP8 ',file);
      const w=buffer.readUInt16LE(26)&0x3fff,h=buffer.readUInt16LE(28)&0x3fff;
      if(inline)assert.deepEqual([w,h],media.sizes[name],file);
      else assert.ok(w>0&&h>0&&w<=300&&h<=180,file);
    }
    for(const file of ['handbook/screens.js','handbook/screens.css'])assert.ok(html.includes(read(file)));
  }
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
