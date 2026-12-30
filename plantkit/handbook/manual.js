// One chapter map drives the tool cards, the embedded reader and the printable edition.
const PlantManual = ((catalog,book) => {
  const secure = value => String(value ?? '').replace(/[&<>"']/g, c =>
    ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const norm = value => value.normalize('NFKC').toLowerCase().replace(/[\s·._-]+/g,'');
  const chapters=new Map(), pages=new Map();
  const pad=n=>String(n).padStart(2,'0');
  const source=new Map(catalog.map(t=>[t.id,t]));
  const out=(href,text,cls='')=>`<a class="${cls}" href="${secure(href)}" target="_blank" rel="noopener noreferrer">${text}</a>`;
  const screens=makeScreenGuide(handbookScreens,secure,out);
  const links={paper:'#papers',notes:'#notes',structure:'#structure'};
  const chapterScript=ch=>ch.more.map(topic=>topic.example).join('\n')+'\n';
  for(const group of book.groups){
    for(const id of group.ids){
      const entry=book.entries[id],tool=source.get(id);
      if(!entry||!tool||chapters.has(id))throw Error('手册章节与工具库不符 '+id);
      const no=pad(chapters.size+1);
      const ch={...entry,no,group,tool,id};
      chapters.set(id,ch);
      [entry,...entry.more||[]].forEach((page,index)=>{
        const key=index?id+'/'+index:id;
        const frames=screens.pages[key];
        const fields=[page.title,page.example,...page.steps.flat(),page.why,page.alternative,
          ...frames.flatMap(f=>[f.title,f.hint,screens.sources[f.source].label]),
          page.deliver,page.caution,...page.refs.flatMap(([name,,description])=>[name,description])].filter(Boolean);
        const heading=norm([tool.name,page.title,page.tags||''].join(' '));
        const haystack=norm([heading,tool.keywords,entry.kind,group.title,...fields].join(' '));
        pages.set(key,{...page,key,index,no:index?no+'.'+index:no,ch,heading,haystack,fields,frames,page:pages.size*2+3});
      });
    }
  }
  const ordered=[...chapters.values()];
  const allPages=[...pages.values()];
  const referenceCount=new Set(allPages.flatMap(p=>p.refs.map(ref=>ref[1]))).size;
  const sourceCount=new Set(allPages.flatMap(p=>p.refs.map(ref=>ref[1])
    .concat(p.frames.map(f=>screens.sources[f.source].url)))).size;
  const validKey=k=>pages.has(k)||k==='resources'?k:'';
  const str=secure;
  const mark=id=>`<span class="hm-mark" aria-hidden="true">${window.toolMarks[id]||''}</span>`;
  const guide=(key,label,cls='',current='')=>
    `<a class="${cls}" data-guide="${key}" href="#manual${key?'/'+key:''}"${key&&key===current?' aria-current="page"':''}>${label}</a>`;
  const openURL=ch=>ch.tool.url||book.web+links[ch.id];
  const resourceList=page=>page.refs.map(([label,url,desc])=>
    out(url,`<b>${str(label)} <span aria-hidden="true">↗</span></b><span>${str(desc)}</span>`,'hm-source')).join('');
  const steps=(p,interactive=false,walk=false)=>p.steps.map((step,i)=>{
    const [title,text,command,result]=step;
    const file=p.scriptStep===i+1;
    const lines=walk&&!file&&command?.includes('\n');
    const code=lines?command.split('\n').map((line,n)=>
      `<button type="button" data-copy-line="${n+1}" title="复制第 ${n+1} 行">${str(line)}</button>`).join('\n'):
      str(file?chapterScript(p.ch):command);
    const commandBlock=command&&interactive?`<section class="hm-example hm-step-code">
      <div><b>${file?scriptLink(p.ch,'下载 '+command):lines?'PyMOL&gt; 点击单行复制':'PyMOL&gt; 命令栏'}</b>
        <span role="status" class="hm-feedback"></span>
        <button type="button" data-hm-copy>${file?'复制脚本':lines?'复制全部':'复制命令'}</button></div>
      <pre tabindex="0"><code${lines?' class="hm-lines"':''}>${code}</code></pre></section>`:'';
    const resultBlock=result&&interactive?`<p class="hm-step-result"><b>看到什么</b>${str(result)}</p>`:'';
    return `<li${interactive?' tabindex="-1"':''}${walk&&i?' hidden':''}><span class="hm-order" aria-hidden="true">${i+1}</span>
      <div><strong>${str(title)}</strong><p>${str(text)}</p>${commandBlock}${resultBlock}${interactive&&!walk?screens.stepLinks(p,i+1):''}</div></li>`;
  }).join('');
  const subpages=ch=>[ch,...ch.more||[]].map((_,i)=>pages.get(i?ch.id+'/'+i:ch.id));
  const fig=()=>`<figure class="hm-figure"><img src="${book.figure}" alt="8WEC 组装体 1 的卡通表示，A 链绿色，B 链蓝色，C 链橙色" width="1050" height="700">
    <figcaption>8WEC · 组装体 1　A 绿 / B 蓝 / C 橙<br>用本章命令在开源 PyMOL 3.2.0a 中绘制</figcaption></figure>`;
  const diagram=p=>p.ch.id==='pymol'&&p.index===2;
  // A standalone HTML file may be opened without its companion downloads.
  function download(file,label){
    const base=window.location.protocol==='file:'?book.web:'';
    return `<a href="${str(base+file)}" download="${file}" target="_blank" rel="noopener noreferrer">${str(label)}</a>`;
  }
  function scriptLink(ch,label){
    return `<a download="overview.pml" href="data:text/plain;charset=utf-8,${encodeURIComponent(chapterScript(ch))}">${str(label)}</a>`;
  }
  const moleculeDesk=out('https://github.com/hegreushioda-cmyk/plantkit/releases/download/moleculedesk-v0.7.0/PlantKit-MoleculeDesk-0.7.0-win-x64.zip','下载植研集分子绘图 0.7.0 .zip（Windows 免安装）');
  const deskLicense='<aside class="hm-license"><strong>没有 License？</strong> Schrödinger 官网安装包需商业或教育许可证，无证使用带水印。植研集分子绘图 0.7.0 内置开源 PyMOL 3.2，永久免 License、无水印，含中文 AI 工作台与原版经典界面。支持搜植物基因名（如 BAK1、AT4G33430）直拉实验与 AlphaFold 结构。</aside>';
  const deskRelease=out('https://github.com/hegreushioda-cmyk/plantkit/releases/tag/moleculedesk-v0.7.0','版本说明与校验值 ↗');
  function exampleLinks(p,walk=false){
    const demo=p.demo?out(p.demo[1],str(p.demo[0])+' ↗'):'';
    if(p.key==='openalex'||p.key==='paper/1'){
      const queries=p.key==='openalex'?p.frames.slice(1):p.frames;
      return demo+queries.map(f=>out(screens.sources[f.source].url,
        str(f.title)+(p.key==='openalex'?' · 两条样例 JSON ↗':' · 复查 ↗'))).join('');
    }
    if(p.ch.id!=='pymol')return demo;
    const kit=(walk?'':download('pymol-8wec.zip','下载出图练习包 .zip'))+deskRelease;
    if(!walk&&p.index&&p.index!==3)return demo+kit;
    return demo+kit+scriptLink(p.ch,'下载本章脚本 .pml');
  }
  function useTool(ch,embedded){
    const label=ch.tool.url?(ch.kind==='桌面软件'?'去下载页':'打开官网'):'使用工具';
    if(embedded&&!ch.tool.url)return `<button class="hm-launch" data-guide-use="${ch.id}">${label} →</button>`;
    return `<a class="hm-launch" href="${str(openURL(ch))}" target="_blank" rel="noopener noreferrer" data-guide-use="${ch.id}">${label} ↗</a>`;
  }
  function search(text,{cards=false}={}){
    const q=text.trim().normalize('NFKC');
    if(!q)return allPages;
    const ref=q.replace(/\s/g,'').match(/^第?(\d{1,2})(\.\d+)?[章节]?$/);
    if(ref)return allPages.filter(p=>p.no===pad(ref[1])+(ref[2]||''));
    const words=q.split(/\s+/).map(norm).filter(Boolean);
    if(!words.length)return [];
    // An explicit task such as "Zotero 去重" should lead to the lesson, not the overview.
    const full=norm(q),groups=[[],[],[],[]];
    for(const p of allPages){
      const name=norm(p.ch.tool.name);
      const terms=full.startsWith(name)&&full!==name&&words.length===1?[name,full.slice(name.length)]:words;
      if(!terms.every(w=>p.haystack.includes(w)))continue;
      if(name===full||p.ch.tool.name.split(/\s+/).some(s=>norm(s)===full))groups[0].push(p);
      else if(p.tags&&terms.every(w=>name===w||norm(p.tags).includes(w)))groups[1].push(p);
      else if(terms.every(w=>p.heading.includes(w)))groups[2].push(p);
      else groups[3].push(p);
    }
    // Keep incidental mentions out of tool results when there is a direct match.
    const primary=groups.slice(0,3).flat();
    return cards&&primary.length?primary:primary.concat(groups[3]);
  }
  function searchRows(results,text){
    const words=text.trim().split(/\s+/).map(norm);
    return results.map(p=>{
      const excerpt=p.fields.slice(1).find(s=>words.some(w=>norm(s).includes(w)))||p.why;
      return guide(p.key,`${mark(p.ch.id)}<div><small>${p.no}　${str(p.ch.tool.name)}</small>
        <b>${str(p.title)}</b><span>${str(excerpt)}</span></div><span aria-hidden="true">→</span>`,'hm-hit');
    }).join('')||'<p class="hm-hint">没有匹配的章节。试试工具名、章号（如 04.3）或关键词（如批注）。</p>';
  }
  function tile(ch){
    return guide(ch.id,`${mark(ch.id)}<div><span class="hm-kicker">${ch.no}　${str(ch.kind)}${ch.more?' · '+ch.more.length+' 节专题':''}</span>
      <b>${str(ch.tool.name)}</b><span>${str(ch.title)}</span></div>${screens.thumbnail(ch.id)}`,'hm-tile');
  }
  function directoryRows(p){
    // A tutorial can also be the source of several screenshots. Keep one row
    // per URL per lesson, searchable under both kinds of resource.
    const rows=new Map(p.refs.map(([label,url,note])=>[url,{label,note,frames:[]}]));
    for(const f of p.frames){
      const {url,label}=screens.sources[f.source];
      if(!rows.has(url))rows.set(url,{label,frames:[]});
      rows.get(url).frames.push(f.title);
    }
    return Array.from(rows,([url,{label,note,frames}])=>{
      const types=[note?'ref':'',frames.length?'image':''].filter(Boolean).join(' ');
      const caption=frames.length?`<small>图源 · ${str(frames.join(' / '))}</small>`:'';
      return `<a class="hm-source" data-types="${types}" href="${str(url)}" target="_blank" rel="noopener noreferrer">
        <b>${str(label)} ↗</b><span>${str(note)}${caption}</span></a>`;
    }).join('');
  }
  function directory(){
    return `<section class="hm-directory">
      <div class="hm-directory-title"><h1 tabindex="-1">教程与资料索引</h1>
        <p>${referenceCount} 个教程和参考链接，连同图源共 ${sourceCount} 个网址。点图或标题看操作，点资料名查原文。</p>
        <input type="search" aria-label="筛选资料" placeholder="按工具、任务或来源筛选，如 Zotero 去重" autocomplete="off">
        <div class="hm-kinds" role="group" aria-label="资料类型">
          <button type="button" data-kind="" aria-pressed="true">全部</button>
          <button type="button" data-kind="ref" aria-pressed="false">教程与参考</button>
          <button type="button" data-kind="image" aria-pressed="false">图源</button>
        </div>
        <span role="status"></span><button type="button" data-reset-sources hidden>清除筛选</button></div>
      ${allPages.map(p=>`<section data-index-key="${p.key}"><h2>${guide(p.key,
        `${screens.thumbnail(p.key)}<span><small>${p.no}　${str(p.ch.tool.name)}</small>${str(p.title)} →</span>`)}</h2>${directoryRows(p)}</section>`).join('')}
      </section>`;
  }
  function filterResources(parent,selection){
    const query=parent.querySelector('input');
    const filters=parent.querySelectorAll('[data-kind]');
    const reset=parent.querySelector('[data-reset-sources]');
    query.value=selection.text;
    function update(){
      const kind=selection.kind;
      selection.text=query.value;
      reset.hidden=!(kind||query.value);
      filters.forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.kind===kind)));
      const terms=query.value.trim().split(/\s+/).map(norm);
      const found=new Set();
      for(const section of parent.querySelectorAll('[data-index-key]')){
        const p=pages.get(section.dataset.indexKey);
        const context=norm(p.no+p.ch.tool.name+p.title+(p.tags||''));
        let show=false;
        for(const link of section.querySelectorAll('.hm-source')){
          const text=context+norm(link.textContent+link.href);
          link.hidden=!link.dataset.types.includes(kind)||!terms.every(t=>text.includes(t));
          if(!link.hidden){show=true;found.add(link.getAttribute('href'))}
        }
        section.hidden=!show;
      }
      parent.querySelector('[role=status]').textContent=found.size?'共 '+found.size+' 个网址（已去重）':'没有匹配资料，请换个关键词或类型。';
    }
    query.oninput=update;
    for(const button of filters)button.onclick=()=>{selection.kind=button.dataset.kind;update()};
    reset.onclick=()=>{selection.kind='';query.value='';update();query.focus()};
    update();
  }
  function home(){
    return `<div class="hm-welcome"><div><span class="hm-kicker">PLANTKIT　/　科研工具手册</span>
        <h1 tabindex="-1">科研工具图解手册</h1><p>${ordered.length} 个工具 · ${pages.size-ordered.length} 节专题 · ${screens.count} 处图解标注</p>
        <div class="hm-samples">${guide('zotero/1','合并重复条目')}${guide('paper/1','补查迟收录论文')}${guide('pymol/2','按链着色')}${guide('resources','查 '+sourceCount+' 个资料链接')}${download('handbook.pdf','下载全册 PDF')}${download('handbook.html','下载离线图文版')}</div>
        </div>${guide('pymol/2',`${screens.thumbnail('pymol/2')}<span>PDB 8WEC　·　PyMOL 出图 →</span>`,'hm-art')}</div>
        <p class="hm-use-note">点工具看操作图，切换图上方的标签可逐步对照。图源、原始教程和示例都在对应章节。图文版可离线阅读，外站查询需要联网。</p>
        ${book.groups.map(g=>`<section class="hm-part"><h2>${str(g.title)}</h2><p>${str(g.intro)}</p>
        <div class="hm-tiles">${g.ids.map(id=>tile(chapters.get(id))).join('')}</div></section>`).join('')}`;
  }
  function navList(current){
    return book.groups.map(g=>{
      const rows=g.ids.map(id=>{
        const ch=chapters.get(id);
        const lessons=subpages(ch).slice(1);
        const row=guide(id,`<span>${ch.no}</span> ${str(ch.tool.name)}`,'hm-nav-title',current);
        const showMore=pages.get(current)?.ch===ch;
        return row+(showMore?lessons.map(p=>guide(p.key,str(p.title),'hm-nav-sub',current)).join(''):'');
      }).join('');
      return rows?`<section><h3>${str(g.title)}</h3>${rows}</section>`:'';
    }).join('');
  }
  function walkthrough(p,siblings){
    const labels=['准备文件','建立视图','按链着色','导出与重跑'];
    const next=siblings[p.index+1];
    const panel=`<div class="hm-instruction">
      <ol class="hm-steps" aria-live="polite">${steps(p,true,true)}</ol>
      <div class="hm-advance">
        <button type="button" data-move="-1" disabled>← 上一步</button>
        <span class="hs-pos">1 / ${p.steps.length}</span>
        <button type="button" data-move="1">下一步 →</button>
        <span data-finish hidden>${next?guide(next.key,'下一节 · '+labels[next.index]+' →'):'<button type="button" data-check>查看交付清单 ↓</button>'}</span>
      </div></div>`;
    return `<header class="hm-strap">${mark(p.ch.id)}
        <div><span>PyMOL　/　第 ${p.no} ${p.index?'节':'章'}　·　PDB 8WEC</span>
          <h1 tabindex="-1">${str(p.title)}</h1></div>
        <a class="hm-software" href="${str(openURL(p.ch))}" data-guide-use="pymol" target="_blank" rel="noopener noreferrer">官网版（需许可）↗</a>
        <span class="hm-demos">${moleculeDesk}${download('pymol-8wec.zip','↓ 下载练习包')}</span></header>
      ${deskLicense}
      <nav class="hm-lessons" aria-label="本章专题">${siblings.map(v=>guide(v.key,
        `<span>${v.no}</span>${labels[v.index]}`,'',p.key)).join('')}</nav>
      ${screens.gallery(p,panel)}`;
  }
  function lesson(p,embedded,walk){
    const ch=p.ch,siblings=subpages(ch),i=allPages.indexOf(p);
    const previous=allPages[i-1],next=allPages[i+1];
    const pager=(other,word)=>other?guide(other.key,`<small>${word}</small>${str(other.index?other.title:other.ch.tool.name)}`):'<span></span>';
    const count=ch.more?.length||0;
    const code=p.example.includes('\n');
    const links=exampleLinks(p,walk);
    const paired=!!p.frames[0].copy;
    const example=`<section class="hm-example"><div><b>${paired?'当前检索式':ch.id==='pymol'&&p.index?'PyMOL 命令':'示例'}</b>
      <button type="button" data-hm-copy>${paired?'复制检索式':code?'复制全部':'复制示例'}</button></div>
      <pre tabindex="0"><code>${str(p.example)}</code></pre>
      ${links?`<div class="hm-demos">${links}</div>`:''}
      <span role="status" class="hm-feedback"></span></section>`;
    const short={paper:['日期对照'],zotero:['导入去重','PDF 批注','Word 引文','同步备份'],molstar:['视图交接'],icn3d:['保存与重开'],pymol:['准备视图','按链着色','输出文件']};
    const intro=walk?walkthrough(p,siblings):`<div class="hm-strap">${mark(ch.id)}<div><span><em class="hm-group">${str(ch.group.title)}　/　</em><em>第 ${p.no} ${p.index?'节':'章'}</em></span>
        <b>${str(ch.tool.name)}</b></div>${useTool(ch,embedded)}</div>
      <h1 tabindex="-1">${str(p.title)}</h1>
      ${ch.id==='pymol'?deskLicense+'<div class="hm-demos">'+moleculeDesk+'</div>':''}
      ${count?`<nav class="hm-lessons" aria-label="本章专题">${siblings.map(v=>guide(v.key,
        str(v.index?(short[ch.id]?.[v.index-1]||v.title):'本章概览'),'',p.key)).join('')}</nav>`:''}
      ${screens.gallery(p)}`;
    const refs=`<section class="hm-refs"><h2>教程与出处 ${guide('resources','全部资料 →')}</h2>${resourceList(p)}</section>`;
    const why=`<p class="hm-reason">${str(p.why)}</p>
      ${p.alternative?`<p class="hm-option"><b>何时换用其他工具</b>　${str(p.alternative)}</p>`:''}`;
    const checks=`<div class="hm-checks" tabindex="-1"><div><h2>${walk&&p.scriptStep?'交付清单':'结果核对'}</h2><p>${str(p.deliver)}</p></div>
        <div><h2>容易忽略的地方</h2><p>${str(p.caution)}</p></div></div>`;
    const flow=walk?`<details class="hm-summary"><summary>${p.index?'本节命令':'示例文件'}${diagram(p)?'、参考图':''}与脚本下载</summary>
          ${why}${example}${diagram(p)?fig():''}</details>
        ${checks}${refs}`:
      `${paired?example:''}${refs}${why}${paired?'':example}
        <h2 class="hm-process">完整操作</h2>
        <ol class="hm-steps">${steps(p,true)}</ol>
        ${diagram(p)?fig():''}${checks}`;
    return `<article class="hm-lesson${walk?' hm-walk':''}">
      ${intro}${flow}
      <section class="hm-related"><h2>关联章节</h2><div class="hm-tiles">${ch.related.map(id=>tile(chapters.get(id))).join('')}</div></section>
      <nav class="hm-pages" aria-label="顺序阅读">${pager(previous,'← 上一节')}${pager(next,'下一节 →')}</nav>
    </article>`;
  }
  function mount(root,{embedded=false}={}){
    const top=embedded?'<button type="button" data-guide-back>← 工具库</button>':out(book.web+'#tools','植研集 ↗');
    root.innerHTML=`<div class="hm-bar">
        <div class="hm-links">${top}${guide('','手册目录','hm-start')}${guide('resources','资料索引')}
        ${embedded?'':'<button type="button" data-hm-print>打印全册</button>'}</div>
        <form class="hm-search" role="search"><input type="search" aria-label="搜索手册" maxlength="140" placeholder="搜索章节、问题、编号或命令" autocomplete="off" spellcheck="false">
        <button type="submit">查找</button></form></div>
        <div class="hm-search-state" hidden><span role="status"></span><button type="button" data-hm-clear>退出搜索</button></div>
        <div class="hm-layout"><nav class="hm-nav" aria-label="手册章节"></nav>
        <nav class="hm-matches" aria-label="搜索结果" hidden></nav><div class="hm-content"></div></div>`;
    const pick=s=>root.querySelector(s);
    const form=pick('form'),input=pick('input'),content=pick('.hm-content'),nav=pick('.hm-nav'),state=pick('.hm-search-state');
    const matches=pick('.hm-matches');
    // Retain the directory filter only for this open reader, including Back.
    const resourceFilter={text:'',kind:''};
    let results=allPages,disposeScreens;
    root.addEventListener('error',screens.fallback,true);
    function displaySearch(){
      results=search(input.value);
      const active=!!input.value.trim();
      state.hidden=!active;
      content.hidden=active;
      matches.hidden=!active;
      state.querySelector('span').textContent=active?`找到 ${results.length} 个章节或专题`:'';
      matches.innerHTML=active?searchRows(results,input.value):'';
    }
    input.addEventListener('input',displaySearch);
    input.addEventListener('keydown',e=>{
      if(e.key==='Escape'&&input.value){e.preventDefault();input.value='';displaySearch()}
    });
    form.onsubmit=e=>{
      e.preventDefault();
      if(!input.value.trim()){input.focus();return}
      if(!results.length){input.focus();return}
      const first=matches.querySelector('a');
      if(results.length===1)first.click();
      else first.focus();
    };
    pick('[data-hm-clear]').onclick=()=>{input.value='';displaySearch();input.focus()};
    pick('[data-hm-print]')?.addEventListener('click',()=>window.print());
    root.addEventListener('click',async e=>{
      const copy=e.target.closest('[data-hm-copy],[data-copy-line]');
      if(!copy)return;
      const line=copy.dataset.copyLine,box=copy.closest('.hm-example');
      const code=line?copy:box.querySelector('code'),message=box.querySelector('[role=status]');
      try{
        await navigator.clipboard.writeText(code.textContent);
        message.textContent=line?'已复制第 '+line+' 行':'已复制';
      }catch{
        const range=document.createRange();range.selectNodeContents(code);
        const selection=window.getSelection();selection.removeAllRanges();selection.addRange(range);
        message.textContent='已选中，请手动复制';
      }
    });
    function leave(){
      disposeScreens?.();
      disposeScreens=null;
    }
    function show(key){
      leave();
      const current=validKey(key);
      const p=pages.get(current);
      const homeMode=!p;
      root.classList.toggle('hm-home',homeMode);
      const isDirectory=current==='resources';
      form.hidden=isDirectory;
      const topic=p?`${p.ch.tool.name} · ${p.title}　|　`:isDirectory?'资料索引 · ':'';
      document.title=topic+'植研集 · 科研工具手册';
      input.value='';
      const desktop=p?.ch.id==='pymol'?window.matchMedia('(min-width: 1001px)'):null;
      function renderLesson(){
        disposeScreens?.();
        content.innerHTML=lesson(p,embedded,!!desktop?.matches);
        const disconnect=screens.connect(content,p);
        desktop?.addEventListener('change',renderLesson);
        disposeScreens=()=>{
          desktop?.removeEventListener('change',renderLesson);
          disconnect();
        };
      }
      if(p)renderLesson();
      else content.innerHTML=isDirectory?directory():home();
      if(isDirectory)filterResources(content,resourceFilter);
      nav.innerHTML=navList(current);
      nav.scrollTop=0;
      nav.querySelector('[aria-current]')?.scrollIntoView({block:'nearest'});
      displaySearch();
      content.querySelector('h1').focus({preventScroll:true});
    }
    return {show,leave};
  }
  return {chapter:id=>chapters.get(id),validKey,
    catalog:ordered.map(c=>c.tool).concat(catalog.filter(t=>!chapters.has(t.id))),
    ordered,allPages,mark,steps,resourceList,openURL,search,subpages,fig,diagram,str,pad,mount,screens,referenceCount,sourceCount};
})(tools,handbookData);
