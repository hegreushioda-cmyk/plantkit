// Printable pages use the same text and external links as the interactive reader.
function makeHandbookPages() {
  const root=document.querySelector('#printBook');
  if(root.childElementCount)return;
  const {ordered,allPages,mark,steps,resourceList,openURL,subpages,fig,diagram,str,pad,screens}=PlantManual;
  const total=allPages.length*2+2;
  const target=key=>'sheet-'+key.replace('/','-');
  const to=(key,label)=>`<a href="#${target(key)}">${label}</a>`;
  const source=(url,label)=>`<a href="${str(url)}" target="_blank" rel="noopener noreferrer">${str(label)} ↗</a>`;
  const frame=(key,number,label,main,cls='')=>`<section class="sheet ${cls}" id="${target(key)}">
      <div class="sheet-top"><span><b>植研集</b>　 PLANTKIT</span><span>${str(label)}</span></div>
      <div class="sheet-body">${main}</div>
      <div class="sheet-foot"><span>${number===2?source(handbookData.web,'植研集'):to('toc','手册目录 ↑')}　 ·　${handbookScreens.date}</span>
      <span>${pad(number)}　/　${total}</span></div>
    </section>`;
  function cover(){
    return frame('front',1,'FIELD GUIDE　 /　 研究工具',`
      <div class="sf-kicker">PLANTKIT　·　RESEARCH TOOLS</div>
      <h1>植物科研工具手册</h1>
      <p class="sf-lead">图解版　/　对照操作界面，核对结果与出处</p>
      <div class="sf-cover-figure">
        <img src="${handbookData.figure}" width="1050" height="700" alt="三种颜色显示的 8WEC 组装体 1">
        <p>${to('pymol/2','图例　/　PDB 8WEC，组装体 1　·　查看 PyMOL 出图步骤 →')}</p>
      </div>
      <div class="sf-contents">
        <div><b>${ordered.length} 章指南 · ${allPages.length-ordered.length} 节专题</b><span>每节先看操作图，翻页查步骤和原始教程。</span></div>
        <div><b>${screens.count} 处图解标注</b><span>橙框标出操作位置，点击图源可查原文。</span></div>
      </div>
      <p class="sf-credit">封面图由开源 PyMOL 3.2.0a 绘制。数据来自 RCSB PDB 8WEC，Wu 等，Nature Plants（2024）。颜色仅区分链。${source('https://www.rcsb.org/structure/8WEC','原始记录')}</p>`,'sf-cover');
  }
  function index(){
    const rows=handbookData.groups.map(g=>`<div class="sf-group"><h3>${str(g.title)} <span>${str(g.tag)}</span></h3>
      ${g.ids.map(id=>{
        const c=PlantManual.chapter(id),sections=subpages(c);
        return to(id,`<span class="sf-index-no">${c.no}</span><b>${str(c.tool.name)}</b><span>${str(c.title)}</span>
        <span>${sections[0].page}–${sections.at(-1).page+1}</span>`);
      }).join('')}</div>`).join('');
    return frame('toc',2,'CONTENTS　 /　 目录',`<h1>按任务查阅</h1>
      <p class="sf-tip">点击章节看图解，下一页有完整步骤。点页脚返回目录。带 ↗ 的链接会打开网站。</p>
      ${rows}`,'sf-index');
  }
  function visual(p){
    const ch=p.ch,paired=p.key+'-text';
    const figures=p.frames.map((f,i)=>{
      const [w,h]=handbookScreens.sizes[f.image];
      const wide=w/h>2.85||(p.frames.length===2&&w/h>2.05);
      return `<figure class="sf-shot${wide?' sf-wide':''}">
        <div class="sf-image">${screens.photo(f)}</div>
        <figcaption>
          <div class="sf-caption-title"><span>${i+1}</span><strong>${str(f.title)}</strong>
            ${to(paired,'第 '+f.step+' 步 →')}</div>
          <p>${str(f.hint)}</p>
          <div class="sf-credit-line">图源　${screens.credit(f)}</div>
        </figcaption>
      </figure>`;
    });
    return frame(p.key,p.page,ch.group.title+'　/　'+ch.tool.name,`
      <div class="sf-meta">${mark(ch.id)}<div>
        <span>${p.no}　 ·　 ${str(ch.tool.name)}　 /　操作图解</span>
        <h1>${str(p.title)}</h1></div>${to(paired,'完整步骤　'+(p.page+1)+' →')}</div>
      <div class="sf-frames" style="--rows:${figures.length}">${figures.join('')}</div>`,
      'sf-screen'+(figures.length===2?' sf-pair':''));
  }
  function sheet(p){
    const {ch}=p;
    const specials=ch.more&&!p.index?`<div class="sf-extra"><b>本章专题</b>　${subpages(ch).slice(1).map(pg=>to(pg.key,pg.title.split(' · ')[0]+'　'+pg.page)).join('　/　')}</div>`:'';
    const sample=`<div class="sf-sample"><label>${ch.id==='pymol'&&p.index?'PyMOL 命令':'示例'}${p.demo?'　 ·　'+source(p.demo[1],p.demo[0]):''}</label><pre>${str(p.example)}</pre></div>`;
    const extras=diagram(p)?`<div class="sf-combo">${sample}${fig()}</div>`:sample;
    // Leave the footer clear on pages with a figure or a long list of topics.
    const compact=diagram(p)||(!p.index&&ch.more?.length>=4);
    return frame(p.key+'-text',p.page+1,ch.group.title+'　/　'+ch.tool.name,`
      <div class="sf-meta">${mark(ch.id)}<div><span>${p.index?'专题':'第'} ${p.no} ${p.index?'':'章'}　 · 　${ch.kind}</span><b>${str(ch.tool.name)}</b></div>
        ${to(p.key,'← 对照图解　'+p.page)}
        ${source(openURL(ch),ch.tool.url?(ch.kind==='桌面软件'?'软件下载':'打开官网'):'站内使用')}</div>
      <h1>${str(p.title)}</h1>
      <p class="sf-why">${str(p.why)}</p>
      ${p.alternative?`<p class="sf-alt"><b>选择建议</b>　${str(p.alternative)}</p>`:''}
      ${extras}
      <ol class="hm-steps">${steps(p)}</ol>
      <div class="sf-notes"><p><b>结果核对</b>　${str(p.deliver)}</p><p><b>注意</b>　${str(p.caution)}</p></div>
      ${specials}
      <div class="sf-source"><h3>教程与出处</h3>${resourceList(p)}</div>
      <div class="sf-related">${p.index?to(ch.id,'回本章概览')+'　 · 　':''}关联章节　${ch.related.map(id=>to(id,PlantManual.chapter(id).no+' '+str(PlantManual.chapter(id).tool.name))).join('　 / 　')}</div>`,compact?'sf-tight':'');
  }
  root.innerHTML=cover()+index()+allPages.map(p=>visual(p)+sheet(p)).join('');
}
window.addEventListener('beforeprint',makeHandbookPages);
