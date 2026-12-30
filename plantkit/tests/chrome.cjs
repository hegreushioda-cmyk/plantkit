
const fs=require('fs'),os=require('os'),path=require('path'),cp=require('child_process'),assert=require('node:assert');
const delay=t=>new Promise(r=>setTimeout(r,t));
const errors=[];
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'plantkitQA-'));
const proc=cp.spawn('C:/Program Files/Google/Chrome/Application/chrome.exe',['--headless=new','--remote-debugging-port=0','--user-data-dir='+dir,'--no-first-run','--no-default-browser-check','--disable-extensions','--disable-background-networking','about:blank'],{windowsHide:true,stdio:'ignore'});
(async()=>{
const portfile=path.join(dir,'DevToolsActivePort');
for(let i=0;i<100&&!fs.existsSync(portfile);i++)await delay(100);
const port=Number(fs.readFileSync(portfile,'utf8').split('\n')[0]);
const tab=(await (await fetch('http://127.0.0.1:'+port+'/json/list')).json()).find(t=>t.type==='page');
const sock=new WebSocket(tab.webSocketDebuggerUrl);
await new Promise(r=>sock.onopen=r);
let counter=0,waiters=new Map();
sock.onmessage=ev=>{
 const m=JSON.parse(ev.data);
 if(m.id)waiters.get(m.id)?.(m.result||m.error);
 if(m.method==='Runtime.exceptionThrown')errors.push(m.params.exceptionDetails.exception.description);
 
};
function call(method,params={}){return new Promise(r=>{waiters.set(++counter,r);sock.send(JSON.stringify({method,params,id:counter}))})}
async function js(expression){const x=await call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(x.exceptionDetails)throw new Error(x.exceptionDetails.exception.description);return x.result.value}
async function wait(exp,n=100){for(let i=0;i<n;i++){if(errors.length)throw Error(errors.join(' '));if(await js(exp))return true;await delay(200)}throw new Error('time out '+exp)}
const shot=async name=>fs.writeFileSync(path.join(os.tmpdir(),name+'.png'),Buffer.from((await call('Page.captureScreenshot')).data,'base64'));
const click=async s=>js(`document.querySelector('${s}').click()`);
async function size(width,height){await call('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false})}
async function checkPortalFit(page){
 for(const width of [340,360,375,390,414,480,600,760,768,900,1020,1024,1119,1120,1280,1440]){
   await size(width,960);
   assert(await js("document.documentElement.scrollWidth<=innerWidth"),page+' horizontal fit '+width);
 }
}
await call('Runtime.enable');await call('Network.enable');await call('Page.enable');
// The portal uses the generated edition, while the workbench counts use the discovery snapshot.
const discoveryTime=Date.parse(require('../data/discovery.json').updatedAt);
const editionTime=Date.parse(require('../data/news-digests.json').briefing.date+'T04:00:00Z');
assert(Number.isFinite(discoveryTime)&&Number.isFinite(editionTime),'fixtures need an update timestamp and an edition date');
const testStarted=Date.now();
await call('Page.addScriptToEvaluateOnNewDocument',{source:`
 if(location.protocol==='file:'){
   const now=Date.now;
   Date.now=()=>now()-(${testStarted})+
     (sessionStorage.getItem('plantkitQA:discoveryClock')?(${discoveryTime}):(${Math.max(discoveryTime,editionTime)}));
 }
`});
await size(1440,960);
await call('Page.navigate',{url:require('url').pathToFileURL(path.resolve(__dirname,'../dist/index.html')).href});
await wait("location.hash==='#portal'&&!!document.querySelector('.mp-masthead')");
assert(await js(`!localStorage.getItem('plantkit:seen:v1')&&
 ['.mp-masthead','.mp-lead','.mp-wire','#mpReads','#mpPeers','#mpCalendar','#mpStructures','#mpToolsRadar'].every(
   selector=>$('#portalPage '+selector).offsetWidth>0)
 &&$$('.mp-wire-item').length>=6&&$$('.mp-read-item').length>=3&&$$('.mp-cal-item').length>=1
 &&!!$('.mp-struct-evidence.is-exp')&&!!$('.mp-struct-evidence.is-pred')`),'portal sections, research evidence and unchanged visit baseline');
assert(await js(`(()=> {
 const art=$('.mp-lead-figure-btn .mp-plate-media'), image=$('img',art);
 if(!image?.src.startsWith('https://www.ebi.ac.uk/pdbe/static/entry/'))return false;
 image.dispatchEvent(new Event('load'));
 const loaded=art.classList.contains('has-image');
 image?.dispatchEvent(new Event('error'));
 return loaded&&!art.classList.contains('has-image')&&!!$('svg polyline',art);
})()`),'Offline lead plate uses real coordinate projection');
assert(await js(`$$('.mp-cluster-switcher button').length>=2&&$$('.mp-cluster-switcher button').length<=6&&
 $$('.mp-cluster-switcher button').every(button=>{const c=PlantNews.get(button.dataset.mpCluster);return !!(c?.plate||c?.structures?.length);})`),'Home shows up to six fresh illustrated topics');
await click('.mp-cluster-switcher button:nth-child(2)');
await click('.mp-lead-title-link');
assert(await js("$('.mp-dossier .mp-interpretation')?.textContent.includes('解读来源')"));
await click('#dismiss');
assert(await js(`$$('#mpReads .mp-read-title-btn').every(btn=>{
 const item=PlantNews.get(btn.dataset.mpDetail);
 return item&&(Date.parse(PlantCalendar.dayAt(Date.now()))-Date.parse(item.date))/86400000<=30;
})`),'Essential reads exclude stale papers older than 30 days');
await click('#mpPeers [data-mp-peer="ownLab"]');
assert(await js("$$('#mpPeers .mp-peer-item').length>=7"),'Dedicated own-lab tab retains all verified lab publications');
await click('#mpPeers [data-mp-peer=""]');
assert(await js("$$('.mp-focus-item').length===9&&$$('.mp-focus-item').every(item=>item.textContent.trim().length>=4)"),
 'Research direction controls show complete labels');
assert(await js("new Set($$('.mp-peer-entity').slice(0,3).map(item=>item.textContent)).size===3"),
 'All peers view rotates through the three followed entities');
await checkPortalFit('portal');
await js(`(() => {
 const item=[...PlantNews.catalog().items.values()].find(item=>
   item.analysis?.mode==='A'&&item.versionLinks?.some(link=>/结构/.test(link.status)));
 if(item)PlantNews.dossier(item);
})()`);
assert(await js(`$('.mp-dossier .mp-interpretation')?.textContent.includes('Mode A')&&
 !!$('.mp-version-chain a[href*="rcsb.org"]')`),'Rule digest names its mode and exposes a traceable PDB version link');
await click('#dismiss');
await click('.mp-wire-tabs [data-mp-wire="AI 科研"]');
assert(await js("$$('.mp-wire-item').length>=5&&$('.mp-wire-list').innerText.includes('Zotero')"));
await click('.mp-wire-title');
assert(await js(`dialog.open&&!!$('.mp-dossier')&&!!$('.mp-dossier a[href^="https:"]')`));
await click('.mp-dossier [data-mp-pin]');
assert.equal(await js("$('#savedNum').textContent"),'1');
await click('#dismiss');
await click('#shelf');
assert(await js("location.hash==='#saved'&&!$('.mp-saved-extra').hidden&&!$('.mp-saved-extra .lit-paper')"));
await click('.mp-saved-extra [data-mp-pin]');
assert(await js("$('.mp-saved-extra').hidden&&$('#savedNum').hidden"));
await js('history.back()');await wait("location.hash==='#portal'");
await click('#mpReads [data-mp-pin]');
assert.equal(await js("$('#savedNum').textContent"),'1');
await click('#mpReads [data-mp-pin]');
assert(await js("$('#savedNum').hidden"));
await js(`window.portalDownloads=[];
 window.originalPortalAnchorClick=HTMLAnchorElement.prototype.click;
 HTMLAnchorElement.prototype.click=async function(){
   if(!this.download)return originalPortalAnchorClick.call(this);
   const blob=await (await fetch(this.href)).blob();
   portalDownloads.push({name:this.download,type:blob.type,body:await blob.text()});
 };`);
await click('[data-mp-meeting]');
assert(await js("frontier.getCompareSelection().length===1&&!$('[data-mp-meeting-export]').disabled"));
await click('[data-mp-meeting-export]');
await wait("portalDownloads.some(file=>file.type.startsWith('text/markdown')&&file.body.includes('组会文献汇报提纲'))");
await click('[data-mp-meeting]');
await click('#mpReads [data-mp-read]');
await wait("location.hash.startsWith('#read')&&!$('#readerPage').hidden");
assert(await js("!localStorage.getItem('plantkit:seen:v1')"));
await click('#backResults');await wait("location.hash==='#portal'");
await click('#mpCalendar [data-mp-calendar=month]');
assert(await js("$('#mpCalendar [data-mp-calendar=month]').ariaPressed==='true'"));
await click('#mpCalendar [data-mp-pin]');
await click('#mpCalendar [data-mp-calendar=saved]');
assert.equal(await js("$$('.mp-cal-item').length"),1);
await click('#mpCalendar [data-mp-ics]');
await wait("portalDownloads.some(file=>file.name.endsWith('.ics')&&file.type.startsWith('text/calendar')&&file.body.includes('BEGIN:VEVENT'))");
await click('#mpCalendar [data-mp-pin]');
assert(await js("!$('.mp-cal-item')&&$('#savedNum').hidden"));
await click('#mpStructures [data-mp-structure=pred]');
assert(await js("!!$('.mp-struct-evidence.is-pred')&&!$('.mp-struct-evidence.is-exp')&&!!$('.mp-struct-plate svg[aria-label]')"));
await click('#mpStructures [data-mp-structure=exp]');
assert(await js("!!$('.mp-struct-evidence.is-exp')&&!$('.mp-struct-evidence.is-pred')"));
await click('#openMorningRoute');
await wait("location.hash==='#morning'&&!!$('.mp-edition-paper')");
assert(await js("$('[data-mp-edition-order=agent]')?.ariaPressed==='true'"));
await click('[data-mp-edition-mode=detail]');
assert(await js("$('[data-mp-edition-mode=detail]').ariaPressed==='true'"));
await checkPortalFit('morning');
await click('[data-mp-edition-export]');
await wait("portalDownloads.some(file=>file.type.startsWith('text/markdown')&&file.body.includes('植研集科研早报'))");
await call('Input.dispatchKeyEvent',{type:'keyDown',key:'/'});
assert(await js("document.activeElement===$('#keywords')"));
await js("$('#keywords').value='HAK5';$('#keywords').dispatchEvent(new Event('input'))");
assert(await js("!$('#portalSearchPop').hidden&&$('#portalSearchPop').innerText.includes('蛋白结构')"));
await click('#portalSearchPop [data-mp-search=news]');
await wait("location.hash.startsWith('#news?q=')&&!!$('.mp-stream-item')");
assert(await js("!$('#newsPage').hidden&&$('.mp-news-searchbar input').value==='HAK5'&&!!$('.mp-news-rail')"));
await click('#newsPage [data-mp-health]');
assert(await js("dialog.open&&$$('.mp-health-wrap > table.mp-health-table tr').length>=30&&$('.mp-health-table').innerText.includes('最近成功')"));
assert(await js(`(() => {
 const sources=$$('.mp-health-table tbody tr');
 const names=new Map(sources.map(row=>[row.cells[0].textContent.trim(),row.cells[1].innerText]));
 return newsData.snapshot.sources.every(source=>!!names.get(source.name))&&
   ['Europe PMC','PubMed','RCSB PDB','Zotero'].every(name=>names.has(name))&&
   sources.some(row=>row.cells[4].textContent!=='—')&&sources.some(row=>row.cells[5].textContent!=='—');
})()`),'Health dialog shows collection state and timestamps across sources');
await click('#dismiss');
await js('history.back()');await wait("location.hash==='#morning'");
await js('history.forward()');await wait("location.hash.startsWith('#news?q=')");
await click('nav [data-page=portal]');
await click('#openPersonalize');
await wait("location.hash==='#subscriptions'&&!!$('#mpAddFollow')");
await js("$('#mpAddFollow').elements.kind.value='institution';$('#mpAddFollow').elements.name.value='QA institution';$('#mpAddFollow').requestSubmit()");
assert(await js("PlantSubscriptions.following().some(item=>item.name==='QA institution')"));
await js(`(() => {
 const entity=PlantSubscriptions.following().find(item=>item.name==='QA institution');
 const key=PlantSubscriptions.entityKey(entity);
 $$('[data-remove-follow]').find(button=>button.dataset.removeFollow===key).click();
})()`);
assert(await js("!PlantSubscriptions.following().some(item=>item.name==='QA institution')&& !localStorage.getItem('plantkit:seen:v1')"));
const topicCount=await js('PlantNews.catalog().clusters.length');
assert(topicCount>6,'The topic archive contains more than the headline switcher');
await click('nav [data-page=news]');
await wait("location.hash==='#news'&&!!$('#newsPage .mp-stream')");
await click('#newsPage [data-filter=category][data-value="专题"]');
const rolling=await js('({embedded:newsData.snapshot.embeddedRollingCount,total:newsData.snapshot.totalRollingCount})');
assert.equal(await js("$('#newsPage .mp-stream-count').textContent"),
 '共 '+topicCount+' 条 · 本页离线收录 '+rolling.embedded+' / '+rolling.total+' 条滚动资讯');
await checkPortalFit('news');
await click('nav [data-page=portal]');
await click('#openPersonalize');
await js(`window.qaPreferences=PlantSubscriptions.preferences();
 for(const [kind,name] of [['direction','生物固氮'],['keyword','SCREW']]){
   const form=$('#mpAddFollow');
   form.elements.kind.value=kind;
   form.elements.kind.dispatchEvent(new Event('change'));
   form.elements.name.value=name;
   form.requestSubmit();
 }`);
assert(await js(`(() => {
 const kinds=PlantSubscriptions.following().map(item=>item.kind);
 const select=$('#mpAddFollow select[name=kind]');
 return select.options.length===5&&[...select.options].every(option=>
   kinds.includes(option.value)&&$$('[data-following] .mp-sub-meta').some(row=>row.textContent.includes(option.textContent)));
})()`),'Subscriptions display all five tracking types');
await checkPortalFit('subscriptions');
const portalReads=()=>js("$$('#mpReads .mp-read-title-btn').map(button=>button.dataset.mpDetail)");
const morningReads=()=>js("$$('#morningPage .mp-edition-block:first-of-type [data-mp-detail]').map(button=>button.dataset.mpDetail)");
const listsDiffer=(a,b)=>a.filter(id=>!b.includes(id)).length>=2;
const presets=[];
for(const index of [0,1,3]){
 await click('#mpPrefs [data-direction-preset="'+index+'"]');
 assert(await js(`$('#mpPrefs [data-direction-preset="${index}"]').ariaPressed==='true'`));
 await click('#subscriptionsPage [data-page=portal]');
 const portal=await portalReads();
 if(index===0){
   for(const [kind,name] of [['direction','生物固氮'],['keyword','SCREW']]){
     await js(`$$('#mpPeers [data-mp-peer]').find(button=>button.dataset.mpPeer.startsWith('${kind}|')&&
       button.textContent.trim()==='${name}').click()`);
     assert(await js(`$$('#mpPeers .mp-peer-entity').some(entity=>entity.textContent==='${name}')`),
       'Tracking matches '+kind);
   }
 }
 await click('#openMorningRoute');
 await wait("location.hash==='#morning'");
 await click('[data-mp-edition-order=profile]');
 await click('[data-mp-edition-mode=detail]');
 const morning=await morningReads();
 assert(portal.length>=5&&morning.length>=3,'Both views contain personalized reads');
 for(const earlier of presets){
   assert(listsDiffer(earlier.portal,portal),'Portal changes with research direction '+index);
   assert(listsDiffer(earlier.morning,morning),'Morning changes with research direction '+index);
 }
 presets.push({portal,morning});
 await click('#morningPage [data-page=portal]');
 await click('#openPersonalize');
}
await js(`$$('#mpPrefs [name=weight]').forEach((input,i)=>{
 input.value=i===3?100:0;
 input.dispatchEvent(new Event('input',{bubbles:true}));
})`);
assert.deepEqual(await js('PlantSubscriptions.preferences().weights'),[0,0,0,100,0]);
await click('#subscriptionsPage [data-page=portal]');
assert.notEqual((await portalReads())[0],presets.at(-1).portal[0],'Portal reranks its top read with recommendation weights');
await click('#openMorningRoute');
await click('[data-mp-edition-order=profile]');
await click('[data-mp-edition-mode=detail]');
assert.notEqual((await morningReads())[0],presets.at(-1).morning[0],'Morning reranks its top read with recommendation weights');
await js(`PlantSubscriptions.setPreferences(window.qaPreferences);
 for(const item of PlantSubscriptions.following().filter(item=>['direction','keyword'].includes(item.kind)))
   PlantSubscriptions.removeFollow(PlantSubscriptions.entityKey(item));`);
await js('HTMLAnchorElement.prototype.click=originalPortalAnchorClick');
await js("sessionStorage.setItem('plantkitQA:discoveryClock','1')");
await click('nav [data-page=home]');
await wait("!!document.querySelector('#featured .front-card')");await delay(220);

const key=key=>call('Input.dispatchKeyEvent',{type:'keyDown',key});
const active=i=>js(`$$('#featured .entry')[${i}].classList.contains('is-active')&&
 $('#homeInspector .paper-preview h2').textContent===(frontier.digest(lists.featured[${i}])?.titleZh||lists.featured[${i}].title)`);
const y=await js("$('#featured .front-card').getBoundingClientRect().top");
const pulseH=await js("$('#studioPulse').getBoundingClientRect().height");
console.log('First paper y:',y,'pulse height:',pulseH,'default window:',await js("$('#windowDays').value"));
await shot('plantkit-v8-final-desktop');
const checkPulse=async()=>assert(await js(`(()=>{
 const bar=$('#studioPulse summary');
 return ['全文 1','摘要 3'].every(label=>Array.from(bar.querySelectorAll('.studio-pill')).some(el=>
   el.innerText.trim()===label&&el.offsetWidth&&el.scrollWidth<=el.clientWidth&&el.getBoundingClientRect().right<=innerWidth))&&bar.scrollWidth<=bar.clientWidth;
})()`),'7-day pulse counts and fit');
await checkPulse();
assert.equal(await js("$('#windowDays').value"),'7','default window must be 7 days');
assert(await js("$('.studio-progress').dataset.window==='近 7 天'"),'pulse strip must show 近 7 天');
assert(y<360&&await active(0),'Paper #1 top y must be < 360px on 1440x960, got '+y);
assert(pulseH>0&&pulseH<90,'Collapsed pulse strip should be compact on desktop, got '+pulseH);
assert(await js(`$('#homeInspector').offsetWidth>=400&&$('#homeInspector .digest').innerText.includes(frontier.digest(lists.featured[0]).keyFindings)&&
 $('#homeInspector .analysis').children.length>=10&&$('#homeInspector .digest').innerText.includes('基于摘要分析')`));
await click('#studioPulse .studio-pulse summary');
assert(await js("$$('#studioPulse .studio-area-stat').length===3&&$$('#studioPulse .studio-highlight').length>=1"),'Expanded pulse must show 3 areas and clickable highlights');
const pulseTargetId=await js("$('#studioPulse .studio-highlight').dataset.paperId");
assert.equal(pulseTargetId,'10.1038/s42003-026-11530-z');
await click('#studioPulse .studio-highlight');
assert(await js(`PlantDiscovery.identity(lists.featured.find((r,i)=>$$('#featured .entry')[i].classList.contains('is-active')))==='${pulseTargetId}'`),'Clicking pulse highlight must inspect it');
const checkFigures=async selector=>assert(await js(`(()=>{
 const el=$('${selector} .digest'),d=discoveryData.digests['${pulseTargetId}'];
 return el.offsetWidth&&el.innerText.includes('核心图注')&&el.innerText.includes(d.keyFigures)&&el.innerText.includes('基于全文分析')&&document.documentElement.scrollWidth<=innerWidth;
})()`),'ETR1 figure legends in '+selector);
await checkFigures('#homeInspector');
await click('#studioPulse .studio-pulse summary');
await click('#openFullReader');await checkFigures('#readerPage');
await click('#backResults');await wait("location.hash==='#home'");
await click('#featured .entry-title');
await js('scrollTo(0,0)');
assert(await active(0),'restore active(0) after pulse highlight click');
for(const width of [390,340,768,1119]){
 await size(width,844);await delay(120);
 if(width===390){
  await shot('plantkit-v8-final-mobile');
 }
 console.log('width',width,await js("({sw:document.documentElement.scrollWidth,iw:innerWidth,top:$('#featured .entry').getBoundingClientRect().top,pulseH:$('#studioPulse').getBoundingClientRect().height})"));
 assert(await js(`!$('#homeInspector').offsetWidth&&$('#featured .entry').getBoundingClientRect().top<360&&document.documentElement.scrollWidth<=innerWidth`),'mobile fit '+width);
 await checkPulse();
 await click('#studioPulse summary');
 await click('#studioPulse .studio-highlight');await wait("location.hash.startsWith('#read')&&!$('#readerPage').hidden");
 await checkFigures('#readerPage');
 await click('#backResults');await wait("location.hash==='#home'");
 if(await js("$('#studioPulse details').open"))await click('#studioPulse summary');
 await click('#featured .entry-title');await wait("location.hash.startsWith('#read')&&!$('#readerPage').hidden");
 await click('#backResults');await wait("location.hash==='#home'");
}
for(const width of [1120,1121,1280,1440]){
 await size(width,960);await wait("!!$('#openFullReader')");
 assert(await js(`document.documentElement.scrollWidth<=innerWidth&&['.ws-rail','.ws-inspector'].every(sel=>{
   const el=$(sel);
   return getComputedStyle(el).position==='sticky'&&el.scrollWidth<=el.clientWidth;
 })`),'sticky panes '+width);
}
await click('#scopeLab');assert(await js("$('#corpus').value==='lab'"));
await js("$('#corpus').value='all';$('#corpus').onchange()");assert(await js("!$('#scopeLab').checked"));
await click('#sourceInfo summary');assert(await js("$('#sourceInfo').innerText.includes('来源状态')"));await click('#sourceInfo summary');
await click('#jumpNote');await key('j');assert(await active(0)&&await js("document.activeElement===$('#decisionNote')"));
await js("$('#decisionNote').blur()");
await key('/');assert(await js("document.activeElement===$('#keywords')"));await key('j');assert(await active(0));
await js("$('#keywords').blur()");
for(const [k,i] of [['j',1],['k',0],['ArrowDown',1],['ArrowUp',0]]){
 await key(k);assert(await active(i),k);
}
await js("scrollTo(0,100);window.beforeClick=scrollY;$$('#featured .front-card')[1].click()");
assert(await active(1)&&await js("scrollY===beforeClick&&location.hash==='#home'&&lastRecords[0].title===lists.featured[1].title"));
await click('#inspectPin');assert(await js("$$('#featured .pin')[1].ariaPressed==='true'"));
await click('#featured .entry:nth-child(2) .pin');assert(await js("$('#inspectPin').ariaPressed==='false'"));
await js("$('#homeInspector #decisionNote').value='QA split';$('#decisionState').value='reading';$('#decisionTags').value='研究,QA'");
await click('#homeInspector #saveDecision');
assert(await js("readingList.get(lists.featured[1]).note==='QA split'&&$('#savedNum').textContent==='1'"));
await click('#openFullReader');assert(await js("!$('#readerPage').hidden&&$('#readerPage #decisionNote').value==='QA split'&&$('#decisionState').value==='reading'"));
await js("$('#decisionNote').value='';$('#decisionTags').value='';$('#saveDecision').click()");
await click('#backResults');await wait("location.hash==='#home'&&!!$('#inspectPin')");
assert(await active(1)&&await js("!$('#decisionNote').value"));
await click('#inspectPin');await click('[data-feed=history]');
assert(await js("lists.featured.length>0&&$('#feedHeading').textContent==='最近阅读'"));
await click('[data-feed=latest]');await js('scrollTo(0,0)');
const widths=[1440,390,340,360,420,421,480,600,680,681,720,760,768,900,1024,1200];
async function layout(name){
 for(const w of widths){
   await size(w,930);
   const overflow=await js("document.documentElement.scrollWidth-innerWidth");
   if(overflow>0)console.log(await js("Array.from(document.querySelectorAll('body *')).filter(e=>e.getBoundingClientRect().right>innerWidth+1).map(e=>e.className).slice(0,10)"));
   if(name==='home')assert(await js(`
     $$('#channels [role=tab]').length===8 &&
     getComputedStyle($('.workspace')).gridTemplateColumns.split(' ').length===(innerWidth<=767?1:innerWidth<1120?2:3) &&
     $$('#channels button').every(b=>/^[0-9]+$/.test(b.querySelector('.tab-count').textContent)&&
       b.scrollWidth<=b.clientWidth&&b.querySelector('.tab-label').scrollWidth<=b.querySelector('.tab-label').clientWidth)
   `),'tabs '+w);
   assert(overflow<=0,name+' '+w);
 }
 await size(1440,960);
}
await layout('home');
assert(await js("$('#visitBar').hidden&&!$('.new-paper')&&JSON.parse(localStorage.getItem('plantkit:seen:v1')).ids.length===discoveryData.snapshot.rows.length"));
for(const width of [1440,340,390]){
 await size(width,930);
 await js(`(()=>{
   const key='plantkit:seen:v1',v=JSON.parse(localStorage.getItem(key));
   const omit=lists.featured.slice(0,2).map(PlantDiscovery.identity);
   v.ids=v.ids.filter(id=>!omit.includes(id));localStorage.setItem(key,JSON.stringify(v))
 })()`);
 await call('Page.reload');
 await wait("!!document.querySelector('.new-paper')");
 assert(await js("$('#visitCount').textContent.includes('上次访问后新增 2 篇')&&$$('.new-paper').length===2"));
 assert(await js('document.documentElement.scrollWidth<=innerWidth'));
 await click('#onlyNew');
 assert(await js("lists.featured.length===2&&$('#onlyNew').getAttribute('aria-pressed')==='true'"));
 await click('#featured .entry:nth-child(2) .entry-title');
 if(width>=1120){
   assert(await active(1)&&await js("location.hash==='#home'&&!$('#featured .entry:nth-child(2) .new-paper')&&$('#visitCount').textContent.includes('新增 1 篇')"));
   await click('#openFullReader');
 }
 await click('#backResults');await wait("location.hash==='#home'&&document.querySelectorAll('.new-paper').length===1");
 assert(await js("lists.featured.length===1&&$('#visitCount').textContent.includes('新增 1 篇')"));
 await click('#markSeen');
 assert(await js("!$('.new-paper')&&$('#onlyNew').hidden&&lists.featured.length>2"));
 await js("$('#frontField').value='entered';$('#frontField').onchange()");
 if(await js("PlantDiscovery.entryUnavailable('entered',discoveryData.snapshot.states.med,discoveryData.snapshot.rows)")){
   assert(await js("$('#featured').innerText.includes('Europe PMC')&&$('#featured').innerText.includes('MEDLINE')&&!!$('#restoreUpdated')"));
   assert(await js('document.documentElement.scrollWidth<=innerWidth'));
   await click('#restoreUpdated');
   assert(await js("$('#frontField').value==='updated'&&!!$('.entry-title')"));
 }else await click('[data-feed=latest]');
}
await size(1440,960);
for(const width of [1440,390,340]){
 await size(width,930);
 let previousDesc='';
 for(const feed of ['latest','week','pre','pdb','high','read','focus','lab']){
   await click('[data-feed='+feed+'] .tab-label');
   const desc=await js("$('#channelDesc').textContent");
   assert(desc&&desc!==previousDesc,feed+' description');
   previousDesc=desc;
   assert(await js(`$$('#channels [role=tab]').every(b=>
     b.ariaSelected===String(b.dataset.feed==='${feed}')&&b.ariaPressed===b.ariaSelected)`),feed+' selection');
   const n=await js("document.querySelectorAll('#featured .front-card').length");
   assert(n>0&&n<=10,feed+' '+n);
   assert(await js("document.documentElement.scrollWidth<=innerWidth"));
   assert(await js(`Number($('[data-feed=${feed}] .tab-count').textContent)>=${n}`));
   if(width===1440){
     assert(await active(0),feed+' inspector selection');
     console.log(feed,n);
   }
 }
 await click('[data-feed=pdb]');
 assert(await js("!!document.querySelector('#featured .struct-card .pdb-id')"),'pdb channel must render struct cards with pdb chips');
 
 await click('[data-feed=latest]');
 await click('#featured .entry-title');
 if(width>=1120)await click('#openFullReader');
 assert(await js("$('.digest').innerText.includes('基于摘要分析')&&$('.excerpt').innerText.length>500&&$('.digest h4').innerText.length>5"));
 assert(await js("document.documentElement.scrollWidth<=innerWidth"));

 await click('#backResults');await wait("location.hash==='#home'");
}
await click('[data-feed=pre]');
const rule=await js("$$('#featured .front-card').findIndex(e=>e.innerText.includes('未生成 AI 速读'))");
if(rule>=0){
 await js("$$('#featured .entry-title')["+rule+"].click()");
 assert(await js("$('.digest').innerText.includes('命中词')&&$('.digest').innerText.includes('未生成 AI 速读')"));
 await click('#backResults');await wait("location.hash==='#home'");
}
await click('#railDrawer summary');await click('#frontFocus input');assert(await js("deskMode.feed==='focus'"));
assert(await js("localStorage.getItem('plantkit:focus:v1')==='[1,2]'"));
const countFocus=await js("Number($('[data-feed=focus] .tab-count').textContent)");
await click('#frontFocus input');
assert(await js("Number($('[data-feed=focus] .tab-count').textContent)")>countFocus);
await click('[data-feed=latest]');
await js("$('#windowDays').value='custom';$('#windowDays').onchange()");
await layout('custom');
await click('[data-feed=latest]');await click('#featured .entry-title');await click('#openFullReader');await layout('reader');
await js("$('#decisionNote').value='QA';$('#decisionTags').value='QA';$('#decisionState').value='reading'");
await click('#saveDecision');await click('#shelf');await layout('saved');
assert(await js("readingList.all()[0].note==='QA'"));
await js("window.files={};HTMLAnchorElement.prototype.click=async function(){if(!this.download)return HTMLElement.prototype.click.call(this);files[this.download.split('.').pop()]=await (await fetch(this.href)).text()}");
await click('.lit-backup-out');await wait("!!files.json");
await click('.lit-choose'); await click('#export');await wait("files.ris?.includes('TY  -')");
await js("const dt=new DataTransfer();dt.items.add(new File([files.json],'qa.json'));const inp=$('.lit-backup input');inp.files=dt.files;inp.dispatchEvent(new Event('change'))");
await delay(400);assert(await js("readingList.all().length===1"));
await click('nav [data-page=notes]');await layout('notes');
assert(await js("$('#notesFeed').innerText.includes('QA')"));
await js("(async()=>{const dt=new DataTransfer();dt.items.add(new File([await (await fetch($('#template').href)).blob()],'blank.xlsx'));const inp=$('#notebook input[type=file]');inp.files=dt.files;inp.dispatchEvent(new Event('change'))})()");
await wait("document.querySelector('.note-head strong')?.textContent==='blank.xlsx'");
await click('nav [data-page=tools]');await layout('tools');assert(await js("$$('.card').length===24"));
assert(await js(`$$('.card').every((card,i)=>{
  const chapter=PlantManual.ordered[i];
  return card.dataset.tool===chapter.id && card.querySelector('.open').hash==='#manual/'+chapter.id &&
    card.querySelector('p').textContent===chapter.title && !!card.querySelector('.guide-direct') &&
    PlantManual.screens.pages[chapter.id].some(f=>f.image===card.querySelector('.hs-thumb img').dataset.screen);
})`),'each card should lead to its tutorial, with a separate launch control');
await click('.tools-heading [data-guide="resources"]');
assert(await js("$('.hm-directory [role=status]').textContent.includes(PlantManual.sourceCount)"));
await js("$('.hm-directory input').value='Zotero 去重';$('.hm-directory input').dispatchEvent(new Event('input'))");
await click('.hm-kinds [data-kind="image"]');
assert(await js(`$$('.hm-directory .hm-source').filter(a=>!a.hidden).every(a=>a.dataset.types.includes('image')) &&
  $('.hm-directory [data-guide="zotero/1"]').offsetWidth>0`));
await click('.hm-directory [data-guide="zotero/1"]');
await click('[data-frame="1"]');
await wait("$('.hs-stage img').naturalWidth===handbookScreens.sizes[$('.hs-stage img').dataset.screen][0]");
await click('.hs-stage');
await click('.hs-zoom [data-turn="1"]');
assert(await js("$('.hs-zoom[open] img').dataset.screen===PlantManual.screens.pages['zotero/1'][2].image"));
await click('.hs-zoom [data-dismiss]');
await wait("!$('.hs-zoom')");
await click('.hs-foot [data-to-step]');
assert(await js("document.activeElement===$$('.hm-steps li')[PlantManual.screens.pages['zotero/1'][2].step-1]"));
await click('[data-show-frame="0"]');
assert(await js(`$('[data-frame="0"]').getAttribute('aria-pressed')==='true'`));
await js("history.back()");
await wait("location.hash==='#manual/resources'&&$('.hm-directory input')?.value==='Zotero 去重'");
await click('[data-reset-sources]');
await click('[data-guide-back]');
  await click('#toolsPage [data-guide=""]');
  assert(await js(`$('.hm-samples [download]').href===handbookData.web+'handbook.pdf'`));
  await click('.hm-samples [data-guide="pymol/2"]');
  assert(await js(`$('.hm-demos [download]').href===handbookData.web+'pymol-8wec.zip'`));
  await size(1280,720);
  await wait("!!$('.hm-instruction')");
  const checkStep=async i=>assert(await js(`(()=>{
    const frame=handbookScreens.pages['pymol/2'][${i}];
    const visible=$$('.hm-instruction li:not([hidden])');
    return visible.length===1 && visible[0].querySelector('code').textContent===handbookData.entries.pymol.more[1].steps[${i}][2] &&
      $('.hs-stage img').dataset.screen===frame.image && $('.hs-hint').textContent===frame.hint &&
      $('.hs-options [aria-pressed=true]').dataset.frame==='${i}' &&
      $('.hs-stage').getBoundingClientRect().right<=$('.hm-instruction').getBoundingClientRect().left &&
      $('.hm-advance').getBoundingClientRect().bottom<=innerHeight;
  })()`),'desktop PyMOL step '+i);
  await checkStep(0);
  await click('[data-move="1"]');await checkStep(1);
  await click('.hs-stage');await click('.hs-zoom [data-turn="1"]');
  await click('.hs-zoom [data-dismiss]');await wait("!$('.hs-zoom')");await checkStep(2);
  await click('[data-frame="3"]');await checkStep(3);
  await click('[data-finish] a');
  assert(await js("location.hash==='#manual/pymol/3' && $('.hm-instruction li:not([hidden]) code').textContent.includes('save ')"));
  await size(1440,960);
  await click('[data-guide-back]');
await js("$('#query').value='去重';$('#query').dispatchEvent(new Event('input'))");
await click('.card .guide-read');
assert(await js("location.hash==='#manual/zotero/1' && $('.hm-lesson h1').textContent.includes('去重')"));
await click('.hm-lessons [data-guide="zotero/3"]');await layout('manual');
assert(await js("location.hash==='#manual/zotero/3' && $('.hm-example code').textContent.includes('Refresh')"));
await click('[data-guide-back]');
assert(await js("location.hash==='#tools' && $('#query').value==='去重' && document.activeElement.dataset.guide==='zotero/1'"));
await click('#erase');
await click('nav [data-page=protein]');await layout('protein');
async function lookupDemo(q){
 await js("$('.lk-form input').value='"+q+"';$('.lk-form form').requestSubmit()");
 await wait("!$('.lk-results').hasAttribute('aria-busy')",120);
 if(await js("!!$('[data-lk=retry]')")){
   await click('[data-lk=retry]');await wait("!$('.lk-results').hasAttribute('aria-busy')",120);
 }
 console.log(q,await js("$('.lk-results').innerText.slice(0,45)||$('.lk-feedback').innerText"));
 assert(await js("!!$('.lk-results').children.length||!!$('.lk-feedback a')"));
 await layout(q);
}
await lookupDemo('BAK1');await click('[data-lk=structure]');await layout('structure');await lookupDemo('8WEC');
await click('nav [data-page=home]');
await js("$('#keywords').value='10.1093/plcell/koag161';$('#mainSearch').requestSubmit()");
await wait("!!document.querySelector('.lit-paper')||!!document.querySelector('#retry')",240);
if(await js("!!$('#retry')")){await click('#retry');await wait("!!document.querySelector('.lit-paper')",220)}
assert(await js("$('.lit-paper').innerText.includes('NSP1')"));await layout('search');
await js("navigator.clipboard.writeText=async x=>{window.testURL=x}");await click('#sharePreset');await wait("!!window.testURL||!!$('#shareURL').value");
await click('#savePreset');await wait("!!localStorage.getItem('plantkit:filters:v1')");
await click('nav [data-page=home]');
await click('[data-feed=pdb]');
const firstPdb=await js("document.querySelector('#featured .struct-card .pdb-id').dataset.pdb");
await click('#featured .struct-card .pdb-id');
await wait("location.hash==='#structure'&&!$('.lk-results').hasAttribute('aria-busy')",120);
assert(await js("$('.lk-form input').value==='"+firstPdb+"'"),'PDB chip must populate structure lookup');
console.log('v6 PDB chip jump ->',firstPdb);
await click('nav [data-page=home]');
await click('[data-feed=latest]');
await js("$('#windowDays').value='7';$('#windowDays').onchange()");
await click('#expandWindow30');
assert.equal(await js("$('#windowDays').value"),'30','expandWindow30 must switch to 30 days');
assert(await js("$('#studioPulse summary').innerText.includes('全文 4')"));
await js("(()=>{const b=document.querySelector('#allFeed');if(b)b.click()})()");
await js("(()=>{while(document.querySelector('#moreFeed'))document.querySelector('#moreFeed').click()})()");
await wait("document.querySelectorAll('#featured .front-card').length>=20",40);
const chips=await js("({origins:document.querySelectorAll('#featured .origin-chip').length,pdbs:document.querySelectorAll('#featured .pdb-chip').length,fts:document.querySelectorAll('#featured .ft-chip').length})");
console.log('v6 chips:',chips);
assert(chips.origins>0&&chips.pdbs>0&&chips.fts>0,'Expected provenance, PDB, and full-text chips in expanded feed: '+JSON.stringify(chips));
await layout('v6-chips');
assert(await js("$('[data-feed=pdb] .tab-label').textContent==='最新蛋白结构'"));
const flagship=[
  "10.1016/j.bbrc.2026.154571",
  "10.64898/2026.12.21.775881",
  "10.1111/pce.71112",
  "10.1038/s41467-026-79495-5",
  "10.20944/preprints202612.0136.v1",
  "10.7554/elife.97196",
  "10.1016/j.cell.2026.11.005",
  "10.1111/jipb.70479",
  "10.1016/j.jbc.2026.113821",
  "10.1111/pce.71140"
];
for(const width of [340,1440]){
 await size(width,930);
 for(const doi of flagship){
   assert(await js(`(()=>{
     const r=discoveryData.snapshot.rows.find(row=>row.doi==='${doi}');
     const d=frontier.digest(r);
     openReader(r);
     return d?.analysisScope==='基于摘要'&&$('.digest h4').textContent===d.titleZh&&
       $('.digest').innerText.includes(d.keyFindings)&&$('.digest').innerText.includes(d.limitations)&&
       $('.excerpt').textContent===r.abstractText&&document.documentElement.scrollWidth<=innerWidth;
   })()`),doi+' at '+width);
   await click('#backResults');await wait("location.hash==='#home'");
 }
}
console.log('v6 Reader verified',flagship.length,'flagship digests at 340 and 1440 px');
const fullIds=await js("Object.keys(discoveryData.digests).filter(id=>discoveryData.digests[id].promptVersion==='xu-fulltext-1')");
assert.equal(fullIds.length,7);
for(const width of [340,1440]){
 await size(width,930);
 for(const id of fullIds){
   assert(await js(`(()=>{
     const r=discoveryData.snapshot.rows.find(row=>row.doi==='${id}'),d=frontier.digest(r);
     openReader(r);
     const panel=$('#readerPage .digest');
     return !frontier.digest({...r,pmcid:'PMC0'})&&panel.innerText.includes('核心图注')&&panel.innerText.includes(d.keyFigures)&&
       panel.innerText.includes(d.limitations)&&panel.innerText.includes('基于全文分析')&&document.documentElement.scrollWidth<=innerWidth;
   })()`),id+' full text at '+width);
   await click('#backResults');await wait("location.hash==='#home'");
 }
}
console.log('Verified 7 full-text digests at 340 and 1440 px, 7-day and 30-day pulse counts and ETR1 highlight');
assert(await js(`(()=>{
 const r=discoveryData.snapshot.rows.find(x=>x.source==='PDB'&&!x.doi&&!x.pmid&&x.tbp);
 const saved={source:r.source,id:r.id,title:r.title};
 openReader(saved);
 return !!$('.reader-struct-ids .pdb-id')&&!!$('.paper-preview a[href="'+paperURL(r)+'"]')&&paperURL(r)==='https://www.rcsb.org/structure/'+r.id;
})()`),'PDB-only history entry must recover structure details and RCSB link');
await click('#backResults');await wait("location.hash==='#home'");
await click('[data-feed=latest]');
// v8 Milestone 2 & 3 interactive QA
await js("$('#windowDays').value='7';$('#windowDays').onchange()");
await click('#openProfile');
await wait("$('dialog').open&&$('#heading').textContent==='我的研究画像'");
await js(`$('#seedPaste').value="TY  - JOUR\\nTI  - Structural basis of BAK1 receptor peptide recognition in Arabidopsis\\nAU  - Xu, Shutong\\nDO  - 10.1038/s41477-026-99999-1\\nPY  - 2026\\nER  -\\n";`);
await click('#seedImportText');
assert(await js("frontier.getProfile().seeds.length===1&&$('#seedMsg').textContent.includes('已导入 1 篇')"),'RIS seed import failed');
await js("$('#seedPaste').value='10.1093/plcell/koag161';");
await click('#seedImportText');
assert(await js("frontier.getProfile().seeds.length===2&&$('#profileCount').textContent==='2'"),'DOI seed import failed');
await click('#dismiss');
await wait("!$('dialog').open");
await js("$$('#featured [data-fb=like]')[0].click()");
await js("$$('#featured [data-fb=dismiss]')[1].click()");
assert(await js("$('#featured [data-fb=like]').getAttribute('aria-pressed')==='true'&&!$('#personalNotice').hidden&&$('#personalNotice').innerText.includes('已隐藏 1 篇')"),'feedback hide/notice failed');
assert(await js("$$('#featured .explore-chip').length>=1"),'Expected exploration slot pill when personalized reranking is active');
await layout('v8-personal');
await click('#toggleShowDismissed');
assert(await js("$('#personalNotice').innerText.includes('重新隐藏')"),'restore dismissed failed');
await click('#toggleShowDismissed');
assert(await js("$('#personalNotice').innerText.includes('已隐藏 1 篇')"),'re-hide dismissed failed');
await click('#togglePersonal');
assert(await js("!frontier.getProfile().settings.enabled&&$('#personalNotice').hidden"),'toggle personal off failed');
await click('#togglePersonal');
assert(await js("frontier.getProfile().settings.enabled&&!$('#personalNotice').hidden"),'toggle personal on failed');
// Multi-paper comparison + BibTeX & Group-meeting Markdown downloads
await js("window.v8files={};HTMLAnchorElement.prototype.click=async function(){if(this.download)v8files[this.download]=await (await fetch(this.href)).text()}");
await js("$$('#featured [data-cmp]').slice(0,3).forEach(el=>{el.checked=true;el.dispatchEvent(new Event('change',{bubbles:true}))})");
assert(await js("!$('#compareBar').hidden&&$('#compareBar').innerText.includes('已选 3 / 6 篇')"),'compareBar count failed');
await click('#barCompare');
await wait("$('dialog').open&&!!$('.studio-compare')");
assert(await js("$$('.studio-compare thead th').length===4&&$$('.studio-compare tbody tr').length===10"),'comparison matrix dimensions wrong');
await click('#cmpDlMeeting');await wait("Object.keys(v8files).some(k=>k.endsWith('.md'))");
await click('#cmpDlBib');await wait("Object.keys(v8files).some(k=>k.endsWith('.bib'))");
assert(await js("Object.entries(v8files).find(([k])=>k.endsWith('.md'))[1].includes('# 组会文献汇报提纲')"),'group meeting markdown invalid');
assert(await js("/^@(article|misc)\\{/m.test(Object.entries(v8files).find(([k])=>k.endsWith('.bib'))[1])"),'bibtex invalid');
await click('#dismiss');
await wait("!$('dialog').open");
await delay(50);
await click('#barClear');
assert(await js("$('#compareBar').hidden"),'compareBar clear failed');
// Clear personal profile test data before offline checks
await click('#openProfile');
await wait("$('dialog').open&&!!$('#profClear')");
await click('#profClear');await click('#profClear');
await wait("frontier.getProfile().seeds.length===0&&Object.keys(frontier.getProfile().feedback).length===0");
await click('#dismiss');
await wait("!$('dialog').open");
// Offline similar research + PDF controller + structured figure evidence persistence across reload
await call('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:-1,uploadThroughput:-1});
await click('#featured .entry-title');
await click('#openFullReader');
await wait("!$('#readerPage').hidden&&!!$('#openPdfBtn')&&!!$('#pdfFileInput[accept*=\".pdf\"]')");
await click('#findSimilarBtn');
await wait("!$('#similarPanel').hidden&&$$('#similarPanel .studio-similar-item').length>=1",40);
assert(await js("$('#similarPanel').innerText.includes('本地')"),'offline findSimilar must show local matches');
// Invalid non-PDF file rejected cleanly
await js("(()=>{const dt=new DataTransfer();dt.items.add(new File(['oops'],'bad.txt',{type:'text/plain'}));const i=$('#pdfFileInput');i.files=dt.files;i.dispatchEvent(new Event('change'))})()");
assert(await js("!$('#pdfMsg').hidden&&$('#pdfMsg').textContent.includes('PDF')"),'invalid pdf error missing');
// Valid local PDF switches to split-pane and closes cleanly
await js("(()=>{const dt=new DataTransfer();dt.items.add(new File(['%PDF-1.4\\n%test'],'sample.pdf',{type:'application/pdf'}));const i=$('#pdfFileInput');i.files=dt.files;i.dispatchEvent(new Event('change'))})()");
assert(await js("$('#previewCols').classList.contains('has-pdf')&&!$('#pdfPane').hidden&&!!$('#pdfPane object.studio-pdf-frame')"),'pdf split-pane failed');
await click('#pdfClose');
assert(await js("!$('#previewCols').classList.contains('has-pdf')&&$('#pdfPane').hidden"),'pdf close failed');
// Structured figure evidence save & reload persistence
const evId=await js("PlantDiscovery.identity(lists.featured[0])");
await js("$('#evFig').value='2c';$('#evPage').value='5';$('#evQuote').value='NSP1 binds NSP2';$('#evComment').value='二聚体界面证据';$('#evAdd').click()");
assert(await js("$('#evCount').textContent==='1'&&$('#evList').innerText.includes('Fig. 2c · p.5')"),'evidence save failed');
await click('#backResults');await wait("location.hash==='#home'");
await call('Page.reload');
await wait("!!document.querySelector('#featured .front-card')");
await js(`openReader(discoveryData.snapshot.rows.find(r=>PlantDiscovery.identity(r)===${JSON.stringify(evId)}))`);
await wait("!$('#readerPage').hidden&&$('#evCount')?.textContent==='1'",40);
assert(await js("$('#evList').innerText.includes('Fig. 2c · p.5')&&$('#evList').innerText.includes('NSP1 binds NSP2')"),'evidence reload persistence failed');
await js("window.v8rfiles={};HTMLAnchorElement.prototype.click=async function(){if(this.download)v8rfiles[this.download]=await (await fetch(this.href)).text()}");
await click('#readerMdBtn');await wait("Object.keys(v8rfiles).some(k=>k.endsWith('.md'))");
assert(await js("Object.values(v8rfiles)[0].includes('Fig. 2c · p.5')"),'reader notes markdown missing evidence');
await click('.studio-ev-rm');
assert(await js("$('#evCount').textContent==='0'"),'evidence remove failed');
await click('#backResults');await wait("location.hash==='#home'");
// Check saved library batch exporters (#litBib, #litNotesMd, #litCompare, #litMeeting)
await js("readingList.collect(lists.featured.slice(0,2))");
await click('#shelf');
await wait("$$('.lit-paper .lit-choose').length>=2");
await js("$$('.lit-paper .lit-choose').slice(0,2).forEach(el=>{el.checked=true;el.dispatchEvent(new Event('change',{bubbles:true}))})");
assert(await js("!$('#litCompare').hidden&&!$('#litMeeting').hidden&&!$('#litBib').hidden&&!$('#litNotesMd').hidden"),'saved batch exporters must show for 2 selected items');
await click('#litCompare');await wait("$('dialog').open&&!!$('.studio-compare')");await click('#dismiss');await wait("!$('dialog').open");
await js("window.v8sfiles={};HTMLAnchorElement.prototype.click=async function(){if(this.download)v8sfiles[this.download]=await (await fetch(this.href)).text()}");
await click('#litBib');await wait("Object.keys(v8sfiles).some(k=>k.endsWith('.bib'))");
await click('#litNotesMd');await wait("Object.keys(v8sfiles).some(k=>k.endsWith('.md'))");
await click('nav [data-page=home]');await wait("location.hash==='#home'");
console.log('v8 profile, rerank, exploration, compare, exporters, offline similar, PDF pane & evidence passed!');
await click('[data-feed=latest]');
await click('#refreshFront');await wait("$('#frontStatus').innerText.includes('继续使用已有快照')",100);
assert(await js("!!$('#featured .entry-title')"));assert.deepEqual(errors,[]);
await call('Browser.close');sock.close();console.log('Chrome passed 16 widths, no JS exceptions or horizontal overflow');
})().catch(e=>{console.error(e,errors);process.exitCode=1}).finally(()=>{proc.kill();setTimeout(()=>process.exit(process.exitCode||0),300)});
