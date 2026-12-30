import {readFileSync, writeFileSync, mkdirSync, copyFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
process.chdir(fileURLToPath(new URL('.', import.meta.url)));
const read = path => readFileSync(path, 'utf8');
const bundle = (files, ext) => files.map(name=>read(name+'.'+ext)).join('\n');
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
const newsSnapshot=JSON.parse(read('data/news-snapshot.json'));
const newsDigests=JSON.parse(read('data/news-digests.json'));
const newsScript='const newsData='+JSON.stringify({snapshot:newsSnapshot,digests:newsDigests}).replaceAll('<','\\u003c')+';\n';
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
const text = read('page.html')
  .replace('/* css */', () => bundle(['site','desk','library','lookup','reader','frontier','studio','briefing','handbook/manual','handbook/screens','morning'],'css'))
  .replace('/* code */', () => 'const discoveryData='+embed+';\n'+newsScript+bookScript+previews+bundle(['discovery','topics','briefing','marks','catalog','handbook/screens','handbook/manual','notes','app','papers','lookup','personal','studio','frontier','reader','calendar','subscriptions','news','morning','desk'],'js'))
  .replace('@template', () => asData('blank.xlsx'));
const guide=read('handbook/standalone.html')
  .replace('@handbookPdf', () => handbook.web+'handbook.pdf')
  .replace('/* css */', () => bundle(['handbook/manual','handbook/screens','handbook/print'],'css'))
  .replace('/* code */', () => bookScript+fullScreens+bundle(['marks','catalog','handbook/screens','handbook/manual','handbook/print'],'js'));
const bytes = Buffer.byteLength(text, 'utf8');
const mb = (bytes / (1024 * 1024)).toFixed(2);
const kb = (bytes / 1024).toFixed(1);
const MAX_BYTES = 2.2 * 1024 * 1024;
if (bytes > MAX_BYTES) {
  throw new Error(`Single-file bundle exceeded 2.2 MiB limit (${mb} MiB)`);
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
console.log(`Built dist/handbook.html · ${Object.keys(handbook.entries).length} chapters · ${images.length} images`);
