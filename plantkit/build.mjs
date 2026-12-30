import {readFileSync, writeFileSync, mkdirSync, copyFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {gzipSync} from 'node:zlib';
import {fitSnapshot} from './pipeline/news/validate.mjs';
import {canonicalUrl} from './pipeline/news/normalize.mjs';
process.chdir(fileURLToPath(new URL('.', import.meta.url)));
const read = path => readFileSync(path, 'utf8');
const bundle = (files, ext) => files.map(name=>read(name+'.'+ext)).join('\n');
const compactCss = css => css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^[ \t]+/gm, '').replace(/\r?\n+/g, '\n').trim();
const asData = file => readFileSync(file).toString('base64');
const {cached}=await import('./pipeline/analyze.mjs');
const snapshot=JSON.parse(read('data/discovery.json'));
const cache=JSON.parse(read('data/digests.json'));
const digests={};
for(const r of snapshot.rows){
  const key=PlantDiscovery.identity(r);
  if(cached(cache,r,cache[key]?.model))digests[key]=cache[key];
}
const embed=JSON.stringify({snapshot,digests}).replaceAll('<','\\u003c');
const {states:newsStates,items:rollingItems=[],...newsSnapshot}=JSON.parse(read('data/news-snapshot.json'));
const {papers,structures,clusters,projections,items,records,briefing,mode,weights,exploreRatio}=JSON.parse(read('data/news-digests.json'));
// Projection coordinates are integers within the 240 × 180 viewbox.
const packedProjections=Object.fromEntries(Object.entries(projections).map(([code,paths])=>[code,paths.map(path=>{
  const points=path.trim().split(/[ ,]+/).map(Number);
  if(points.length%2||points.some((value,i)=>!Number.isInteger(value)||value<0||value>(i%2?180:240)))return path;
  return '~'+Buffer.from(points).toString('base64');
})]));
const recordStatuses=new Map((records||[]).map(row=>[row.id,row.status]));
const newsDigests={papers,structures,projections:packedProjections,
  clusters:clusters.map(({contentHash,sourceIds,promptVersion,...topic})=>topic),
  items:items?.map(({contentHash,sourceIds,sourceRecordIds,promptVersion,collectorIds,score,factors,matchedDirections,related,...digest})=>digest),
  briefing,mode,weights,exploreRatio};
const editionRecords=records?.map(({origins,version,related,...row})=>{
  const versions=related?.filter(id=>recordStatuses.has(id)&&recordStatuses.get(id)!==row.status);
  return versions?.length?{...row,related:versions}:row;
})||[];
const newsBlock=(packed,count)=>'const newsData='+JSON.stringify({
  snapshot:{...newsSnapshot,totalRollingCount:rollingItems.length,embeddedRollingCount:count},
  digests:newsDigests,packed
}).replaceAll('<','\\u003c')+';\n';
const handbook=JSON.parse(read('handbook/chapters.json'));
handbook.figure='data:image/webp;base64,'+asData('handbook/8wec.webp');
const bookScript='const handbookData='+JSON.stringify(handbook).replaceAll('<','\\u003c')+';\n';
// The desk can show a small local preview even if a saved index.html has lost its
// companion files. Both dedicated offline editions include every original image.
const screens=JSON.parse(read('handbook/screens.json'));
const images=Object.keys(screens.sizes);
mkdirSync('dist/screens',{recursive:true});
for(const name of images){
  if(!/^[a-z][a-z0-9-]+$/.test(name))throw Error('Invalid handbook asset '+name);
  copyFileSync('handbook/screens/'+name+'.webp','dist/screens/'+name+'.webp');
}
const imageBundle=folder=>Object.fromEntries(images.map(name=>[name,
  'data:image/webp;base64,'+asData('handbook/'+folder+'/'+name+'.webp')]));
const screenScript=inline=>'const handbookScreens='+JSON.stringify({...screens,inline,
  images:imageBundle(inline?'screens':'previews')}).replaceAll('<','\\u003c')+';\n';
const previews=screenScript(false),fullScreens=screenScript(true);
const base = read('page.html')
  .replace('/* css */', () => compactCss(bundle(['site','desk','library','lookup','reader','frontier','studio','briefing','morning'],'css'))+'\n'+bundle(['handbook/manual','handbook/screens'],'css'))
  .replace('/* code */', () => 'const discoveryData='+embed+';\n/* news data */'+bookScript+previews+bundle(['discovery','topics','briefing','marks','catalog','handbook/screens','handbook/manual','notes','app','papers','lookup','personal','studio','frontier','reader','calendar','subscriptions','news-core','news','morning','desk'],'js'))
  .replace('@template', () => asData('blank.xlsx'));
const MAX_BYTES = Math.floor(2.45 * 1024 * 1024);
const TARGET_BYTES = Math.floor(2.18 * 1024 * 1024);
const remaining = TARGET_BYTES - Buffer.byteLength(base.replace('/* news data */', ''));
const rankedNews = fitSnapshot({items:rollingItems}, Infinity).items;
const recordKeys = row => [
  row.id,row.doi,row.doi&&'paper:'+row.doi,row.pmid,row.pmid&&'pmid:'+row.pmid,
  row.code,row.code&&'pdb:'+row.code,row.code&&'structure:'+row.code,row.code&&'model:'+row.code
].filter(Boolean).map(key=>String(key).toLowerCase()).concat(row.url?[canonicalUrl(row.url)]:[]).filter(Boolean);
const curatedRows=[...(newsSnapshot.stories||[]),...(newsSnapshot.tools||[]),...(newsSnapshot.events||[]),
  ...(newsSnapshot.papers||[]),...(newsSnapshot.structures||[])];
const protectedKeys = new Set([
  ...(briefing?.itemIds||[]),...(briefing?.sections||[]).flatMap(section=>section.itemIds||[]),
  ...clusters.flatMap(topic=>[topic.lead,...(topic.papers||[]),...(topic.structures||[]),...(topic.recordIds||[]),...(topic.stories||[])]),
  ...Object.keys(papers||{}),...Object.keys(structures||{})
].filter(Boolean).map(key=>String(key).toLowerCase()).concat(curatedRows.flatMap(recordKeys)));
const manuallyVerified = row => row.curated===true||row.verified===true||row.mode==='curated'||row.status==='人工核验'||
  row.verification==='人工核验'||row.verification?.includes?.('人工核验');
for(const row of [...(items||[]),...(records||[])]){
  const keys=[...recordKeys(row),...(row.origins||[]).flatMap(recordKeys)];
  if(manuallyVerified(row)||keys.some(key=>protectedKeys.has(key))){
    for(const key of keys)protectedKeys.add(key);
  }
}
const protectedNews=[], optionalNews=[];
for(const row of rankedNews){
  (manuallyVerified(row)||recordKeys(row).some(key=>protectedKeys.has(key))?protectedNews:optionalNews).push(row);
}
const packEdition = count => {
  const items=[...protectedNews,...optionalNews.slice(0,count)];
  const packed=gzipSync(JSON.stringify({items,records:editionRecords})).toString('base64');
  return newsBlock(packed,items.length);
};
let optionalCount=optionalNews.length, block=packEdition(optionalCount);
if(Buffer.byteLength(block)>remaining){
  let lower=0, upper=optionalCount;
  while(lower<upper){
    const middle=Math.ceil((lower+upper)/2);
    if(Buffer.byteLength(packEdition(middle))<=remaining)lower=middle;
    else upper=middle-1;
  }
  optionalCount=lower;
  block=packEdition(optionalCount);
}
const count=protectedNews.length+optionalCount;
const text = base.replace('/* news data */', () => block);
const guide=read('handbook/standalone.html')
  .replace('@handbookPdf', () => handbook.web+'handbook.pdf')
  .replace('/* css */', () => bundle(['handbook/manual','handbook/screens','handbook/print'],'css'))
  .replace('/* code */', () => bookScript+fullScreens+bundle(['marks','catalog','handbook/screens','handbook/manual','handbook/print'],'js'));
const bytes = Buffer.byteLength(text, 'utf8');
const mb = (bytes / (1024 * 1024)).toFixed(2);
const kb = (bytes / 1024).toFixed(1);
if (bytes > MAX_BYTES) {
  throw new Error(`Single-file bundle exceeded 2.45 MiB limit (${mb} MiB)`);
}
mkdirSync('dist',{recursive:true});
writeFileSync('dist/index.html', text);
writeFileSync('dist/handbook.html', guide);
for(const file of ['handbook.pdf','pymol-8wec.zip']){
  copyFileSync('handbook/'+file,'dist/'+file);
}
if(process.argv.includes('--tools-first')){
  writeFileSync('dist/tools.html',text.replace('<body>','<body data-start="tools">').replace(previews,()=>fullScreens));
}
writeFileSync('../植研集.html', text);
console.log(`Built dist/index.html (${kb} KB / ${mb} MB) · ${snapshot.rows.length} rows · ${Object.keys(digests).length} valid digests`);
console.log('Embedded '+count+' / '+rollingItems.length+' rolling news items');
console.log(`Built dist/handbook.html · ${Object.keys(handbook.entries).length} chapters · ${images.length} images`);
