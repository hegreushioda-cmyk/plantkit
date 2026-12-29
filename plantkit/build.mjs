import {readFileSync, writeFileSync, mkdirSync} from 'node:fs';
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
const text = read('page.html')
  .replace('/* css */', () => bundle(['site','desk','library','lookup','reader','frontier','studio','briefing'],'css'))
  .replace('/* code */', () => 'const discoveryData='+embed+';\n'+bundle(['discovery','topics','briefing','marks','catalog','notes','app','papers','lookup','personal','studio','frontier','reader','desk'],'js'))
  .replace('@template', () => asData('blank.xlsx'));
const bytes = Buffer.byteLength(text, 'utf8');
const mb = (bytes / (1024 * 1024)).toFixed(2);
const kb = (bytes / 1024).toFixed(1);
const MAX_BYTES = 2.5 * 1024 * 1024;
mkdirSync('dist',{recursive:true});
writeFileSync('dist/index.html', text);
writeFileSync('../植研集.html', text);
console.log(`Built dist/index.html (${kb} KB / ${mb} MB) · ${snapshot.rows.length} rows · ${Object.keys(digests).length} valid digests`);
if (bytes > MAX_BYTES) {
  throw new Error(`Single-file bundle exceeded 2.5 MB limit (${mb} MB)`);
}
