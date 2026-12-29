// One chapter map drives the tool cards, the embedded reader and the printable edition.
const PlantManual = ((catalog,book) => {
  const secure = value => String(value ?? '').replace(/[&<>"']/g, c =>
    ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const norm = value => value.normalize('NFKC').toLowerCase().replace(/[\s·._-]+/g,'');
  const chapters=new Map(), pages=new Map();
  const pad=n=>String(n).padStart(2,'0');
  const source=new Map(catalog.map(t=>[t.id,t]));
  const links={paper:'#papers',notes:'#notes',structure:'#structure'};
  for(const group of book.groups){
    for(const id of group.ids){
      const entry=book.entries[id],tool=source.get(id);
      if(!entry||!tool||chapters.has(id))throw Error('手册章节与工具库不符 '+id);
      const no=pad(chapters.size+1);
      const ch={...entry,no,group,tool,id};
      chapters.set(id,ch);
      [entry,...entry.more||[]].forEach((page,index)=>{
        const key=index?id+'/'+index:id;
        const fields=[page.title,page.example,...page.steps.flat(),page.why,page.alternative,
          page.deliver,page.caution,...page.refs.flatMap(([name,,description])=>[name,description])].filter(Boolean);
        const heading=norm([tool.name,page.title,page.tags||''].join(' '));
        const haystack=norm([heading,tool.keywords,entry.kind,group.title,...fields].join(' '));
        pages.set(key,{...page,key,index,no:index?no+'.'+index:no,ch,heading,haystack,fields,page:pages.size+3});
      });
    }
  }
  const ordered=[...chapters.values()];
  const allPages=[...pages.values()];
  const validKey=k=>pages.has(k)?k:'';
  const str=secure;
  const mark=id=>`<span class="hm-mark" aria-hidden="true">${window.toolMarks[id]||''}</span>`;
  const guide=(key,label,cls='',current='')=>
    `<a class="${cls}" data-guide="${key}" href="#manual${key?'/'+key:''}"${key&&key===current?' aria-current="page"':''}>${label}</a>`;
  const out=(href,text,cls='')=>`<a class="${cls}" href="${str(href)}" target="_blank" rel="noopener noreferrer">${text}</a>`;
  const openURL=ch=>ch.tool.url||book.web+links[ch.id];
  const resourceList=page=>page.refs.map(([label,url,desc])=>
    out(url,`<b>${str(label)} <span aria-hidden="true">↗</span></b><span>${str(desc)}</span>`,'hm-source')).join('');
  const steps=p=>p.steps.map(([title,text],i)=>`<li><span class="hm-order" aria-hidden="true">${i+1}</span>
    <div><strong>${str(title)}</strong><p>${str(text)}</p></div></li>`).join('');
  const subpages=ch=>[ch,...ch.more||[]].map((_,i)=>pages.get(i?ch.id+'/'+i:ch.id));
  const fig=()=>`<figure class="hm-figure"><img src="${book.figure}" alt="8WEC 组装体 1 的卡通表示，A 链绿色，B 链蓝色，C 链橙色" width="1050" height="700">
    <figcaption>8WEC · 组装体 1　A 绿 / B 蓝 / C 橙<br>用本章命令在开源 PyMOL 3.2.0a 中绘制</figcaption></figure>`;
  const diagram=p=>p.ch.id==='pymol'&&p.index===2;
  // A standalone HTML file may be opened without its companion downloads.
  function download(file,label){
    const base=window.location.protocol==='file:'?book.web:'';
    return `<a href="${str(base+file)}" download="${file}" target="_blank" rel="noopener noreferrer">${str(label)}</a>`;
  }
  function exampleLinks(p){
    const demo=p.demo?out(p.demo[1],str(p.demo[0])+' ↗'):'';
    if(p.ch.id!=='pymol')return demo;
    const kit=download('pymol-8wec.zip','下载出图练习包 .zip');
    if(p.index&&p.index!==3)return demo+kit;
    const script=p.ch.more.map(topic=>topic.example).join('\n')+'\n';
    return demo+kit+`<a download="overview.pml" href="data:text/plain;charset=utf-8,${encodeURIComponent(script)}">下载本章脚本 .pml</a>`;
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
      <b>${str(ch.tool.name)}</b><span>${str(ch.title)}</span></div><span class="hm-arrow" aria-hidden="true">→</span>`,'hm-tile');
  }
  function home(){
    return `<div class="hm-welcome"><div><span class="hm-kicker">PLANTKIT　/　科研工具手册</span>
        <h1 tabindex="-1">从研究任务找工具</h1><p>${ordered.length} 个工具 · ${pages.size-ordered.length} 节专题 · ${book.date} 核对</p>
        <div class="hm-samples">${guide('paper/1','补查迟收录论文')}${guide('zotero/3','Word 引用排错')}${guide('pymol/2','看实测出图')}${download('handbook.pdf','下载全册 PDF')}</div>
        </div>${guide('pymol/2',`<img src="${book.figure}" width="1050" height="700" alt="查看 PyMOL 按链着色示例"><span>PDB 8WEC　·　PyMOL 出图 →</span>`,'hm-art')}</div>
        <p class="hm-use-note">按工具名或问题搜索。每章先看适用场景、示例和核对方法，点「打开官网」再前往外站。手册可离线阅读，数据库查询和外部教程需要联网。</p>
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
  function lesson(p,embedded){
    const ch=p.ch,siblings=subpages(ch),i=allPages.indexOf(p);
    const previous=allPages[i-1],next=allPages[i+1];
    const pager=(other,word)=>other?guide(other.key,`<small>${word}</small>${str(other.index?other.title:other.ch.tool.name)}`):'<span></span>';
    const count=ch.more?.length||0;
    const code=p.example.includes('\n');
    const links=exampleLinks(p);
    return `<article class="hm-lesson">
      <div class="hm-strap">${mark(ch.id)}<div><span><em class="hm-group">${str(ch.group.title)}　/　</em><em>第 ${p.no} ${p.index?'节':'章'}</em></span>
        <b>${str(ch.tool.name)}</b></div>${useTool(ch,embedded)}</div>
      <h1 tabindex="-1">${str(p.title)}</h1>
      <p class="hm-reason">${str(p.why)}</p>
      ${p.alternative?`<p class="hm-option"><b>何时换用其他工具</b>　${str(p.alternative)}</p>`:''}
      ${count?`<nav class="hm-lessons" aria-label="本章专题">${siblings.map(v=>guide(v.key,`<span>${v.no}</span>${str(v.index?v.title:'本章概览')}`,'',p.key)).join('')}</nav>`:''}
      <section class="hm-example"><div><b>${ch.id==='pymol'&&p.index?'PyMOL 命令':'示例'}</b>
         <button type="button" data-hm-copy>${code?'复制全部':'复制示例'}</button></div>
         <pre tabindex="0"><code>${str(p.example)}</code></pre>
         ${links?`<div class="hm-demos">${links}</div>`:''}
         <span role="status" class="hm-feedback"></span></section>
      <ol class="hm-steps">${steps(p)}</ol>
      ${diagram(p)?fig():''}
      <div class="hm-checks"><div><h2>结果核对</h2><p>${str(p.deliver)}</p></div>
        <div><h2>容易忽略的地方</h2><p>${str(p.caution)}</p></div></div>
      <section class="hm-refs"><h2>教程与出处</h2>${resourceList(p)}</section>
      <section class="hm-related"><h2>关联章节</h2><div class="hm-tiles">${ch.related.map(id=>tile(chapters.get(id))).join('')}</div></section>
      <nav class="hm-pages" aria-label="顺序阅读">${pager(previous,'← 上一节')}${pager(next,'下一节 →')}</nav>
    </article>`;
  }
  function mount(root,{embedded=false}={}){
    const top=embedded?'<button type="button" data-guide-back>← 工具库</button>':out(book.web+'#tools','植研集 ↗');
    root.innerHTML=`<div class="hm-bar">
        <div class="hm-links">${top}${guide('','手册目录','hm-start')}
        ${embedded?'':'<button type="button" data-hm-print>打印全册</button>'}</div>
        <form class="hm-search" role="search"><input type="search" aria-label="搜索手册" maxlength="140" placeholder="搜索章节、问题、编号或命令" autocomplete="off" spellcheck="false">
        <button type="submit">查找</button></form></div>
        <div class="hm-search-state" hidden><span role="status"></span><button type="button" data-hm-clear>退出搜索</button></div>
        <div class="hm-layout"><nav class="hm-nav" aria-label="手册章节"></nav>
        <nav class="hm-matches" aria-label="搜索结果" hidden></nav><div class="hm-content"></div></div>`;
    const pick=s=>root.querySelector(s);
    const form=pick('form'),input=pick('input'),content=pick('.hm-content'),nav=pick('.hm-nav'),state=pick('.hm-search-state');
    const matches=pick('.hm-matches');
    let results=allPages;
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
      const copy=e.target.closest('[data-hm-copy]');
      if(!copy)return;
      const box=copy.closest('.hm-example'),code=box.querySelector('code'),message=box.querySelector('[role=status]');
      try{
        await navigator.clipboard.writeText(code.textContent);
        message.textContent='已复制';
      }catch{
        const range=document.createRange();range.selectNodeContents(code);
        const selection=window.getSelection();selection.removeAllRanges();selection.addRange(range);
        message.textContent='已选中，请手动复制';
      }
    });
    function show(key){
      const current=validKey(key);
      const p=pages.get(current);
      const homeMode=!p;
      root.classList.toggle('hm-home',homeMode);
      const topic=p?`${p.ch.tool.name} · ${p.title}　|　`:'';
      document.title=topic+'植研集 · 科研工具手册';
      input.value='';
      content.innerHTML=p?lesson(p,embedded):home();
      nav.innerHTML=navList(current);
      nav.scrollTop=0;
      nav.querySelector('[aria-current]')?.scrollIntoView({block:'nearest'});
      displaySearch();
      content.querySelector('h1').focus({preventScroll:true});
    }
    return {show};
  }
  return {chapter:id=>chapters.get(id),validKey,
    catalog:ordered.map(c=>c.tool).concat(catalog.filter(t=>!chapters.has(t.id))),
    ordered,allPages,mark,steps,resourceList,openURL,search,subpages,fig,diagram,str,pad,mount};
})(tools,handbookData);
