// A focus box is a percentage of the unpadded image. Cards, the reader, the
// large-image dialog and printed sheets all point to the same lesson data.
function makeScreenGuide(media, str, out) {
  const {pages, images, sizes, sources, inline}=media;
  const poster={structure:1, eplant:1, molstar:1, notes:1, afdb:1, plantreactome:1, zotbib:2, openalex:1};
  const url=name=>inline?images[name]:'screens/'+name+'.webp';
  const count=Object.values(pages).reduce((n,set)=>n+set.length,0);
  const icon=(d)=>`<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
  const expand=icon('M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5');
  const closeIcon=icon('m5 5 14 14M19 5 5 19');
  const credit=frame=>{
    const info=sources[frame.source];
    const license=info.license?out('https://creativecommons.org/licenses/'+info.license+'/4.0/',
      'CC '+info.license.toUpperCase()+' 4.0'):'';
    return `${out(info.url,str(info.label)+' ↗')}${license?' · '+license+'（节选标注）':''}`;
  };
  const box=([x,y,w,h])=>`<span aria-hidden="true" class="hs-box" style="left:${x}%;top:${y}%;width:${w}%;height:${h}%"></span>`;
  function photo(f,small=false){
    const [w,h]=sizes[f.image];
    const src=small?images[f.image]:url(f.image);
    return `<span class="hs-picture" style="--ratio:${(w/h).toFixed(5)};--width:${w}px">
      <img data-screen="${f.image}" width="${w}" height="${h}" src="${src}" alt="${small?'':str(f.title+' · '+sources[f.source].label)}"${small?' loading="lazy" decoding="async"':''}>${box(f.box)}</span>`;
  }
  function thumbnail(key){
    const frames=pages[key],frame=frames[poster[key]||0];
    return `<span class="hs-thumb" aria-hidden="true">${photo(frame,true)}</span>`;
  }
  const row=(f,i)=>`<button type="button" data-frame="${i}" aria-pressed="${i===0}"><b>${i+1}</b>${str(f.title)}</button>`;
  function detail(f,walk){
    return `<button type="button" class="hs-stage" data-large aria-label="放大查看 · ${str(f.title)}">${photo(f)}</button>
      <div class="hs-notice" hidden>当前显示小图。打开或下载图文手册可查看高清原图。</div>
      <p class="hs-hint">${str(f.hint)}</p>
      <div class="hs-foot"><span>图源　${credit(f)}</span>
        ${walk?'':`<button type="button" data-to-step="${f.step}">看第 ${f.step} 步 ↓</button>`}</div>`;
  }
  function gallery(p,panel=''){
    const zoom=`<button type="button" data-large>${expand}放大看图</button>`;
    if(panel)return `<section class="hs-gallery" aria-label="图解与分步命令">
      <div class="hs-options" role="group" aria-label="切换操作步骤">${p.frames.map(row).join('')}</div>
      <div class="hs-visual"><div class="hs-top"><h2>界面对照</h2>${zoom}</div>
        <div class="hs-detail">${detail(p.frames[0],true)}</div></div>${panel}</section>`;
    return `<section class="hs-gallery" aria-label="操作图解">
      <header class="hs-top"><h2>操作图解</h2><span class="hs-pos" aria-live="polite">1 / ${p.frames.length}</span>
        ${zoom}</header>
      <div class="hs-options" role="group" aria-label="切换操作画面">${p.frames.map(row).join('')}</div>
      <div class="hs-detail">${detail(p.frames[0])}</div>
    </section>`;
  }
  function stepLinks(p,step){
    return p.frames.map((f,i)=>f.step===step?
      `<button type="button" data-show-frame="${i}">图 ${i+1} · ${str(f.title)}</button>`:'').join('');
  }
  // The preview stays available if the main site was saved without screens/.
  function fallback(e){
    const img=e.target;
    if(inline||!img.matches?.('img[data-screen]')||img.dataset.reduced)return;
    img.dataset.reduced='true';
    img.src=images[img.dataset.screen];
    const notice=img.closest('.hs-detail,dialog')?.querySelector('.hs-notice');
    if(notice)notice.hidden=false;
  }
  function connect(root,p){
    const gallery=root.querySelector('.hs-gallery');
    const tabs=Array.from(gallery.querySelectorAll('[data-frame]'));
    const panel=gallery.querySelector('.hs-detail');
    const example=root.querySelector('.hm-example');
    const steps=root.querySelectorAll('.hm-steps li');
    const walk=gallery.querySelector('.hm-instruction');
    let index=0,dialog=null;
    const current=()=>p.frames[index];
    function select(i,focus=false){
      index=(i+p.frames.length)%p.frames.length;
      const f=current();
      tabs.forEach((tab,n)=>tab.setAttribute('aria-pressed',String(n===index)));
      if(focus)tabs[index].focus({preventScroll:true});
      gallery.querySelector('.hs-pos').textContent=(index+1)+' / '+tabs.length;
      panel.innerHTML=detail(f,walk);
      if(walk){
        steps.forEach((step,n)=>{step.hidden=n!==f.step-1});
        const last=index===tabs.length-1;
        walk.querySelector('[data-move="-1"]').disabled=index===0;
        walk.querySelector('[data-move="1"]').hidden=last;
        walk.querySelector('[data-finish]').hidden=!last;
        walk.querySelectorAll('.hm-feedback').forEach(el=>el.textContent='');
      }
      if(f.copy){
        example.querySelector('code').textContent=f.copy;
        example.querySelector('[role=status]').textContent='';
      }
      if(dialog)updateDialog();
    }
    function resizePhoto(big){
      const area=dialog.querySelector('.hs-scroll'),picture=area.querySelector('.hs-picture');
      area.classList.toggle('hs-actual',big);
      dialog.querySelector('[data-scale]').textContent=big?'查看全图':'放大细节';
      // Long captions / credits can reduce the space left for portrait images.
      picture.style.removeProperty('--limit');
      if(!big&&area.scrollHeight>area.clientHeight){
        const style=getComputedStyle(area);
        const room=area.clientHeight-parseFloat(style.paddingTop)-parseFloat(style.paddingBottom);
        picture.style.setProperty('--limit',Math.floor(room)+'px');
      }
      // Measure the painted callout. This includes padding, margins and any
      // scrollbar introduced when switching from a wide to a tall screenshot.
      const mark=picture.querySelector('.hs-box').getBoundingClientRect();
      const rect=area.getBoundingClientRect();
      area.scrollTo({left:big?area.scrollLeft+mark.left-rect.left+(mark.width-area.clientWidth)/2:0,
        top:big?area.scrollTop+mark.top-rect.top+(mark.height-area.clientHeight)/2:0,behavior:'instant'});
    }
    function updateDialog(){
      const f=current();
      const area=dialog.querySelector('.hs-scroll');
      const big=area.childElementCount?area.classList.contains('hs-actual'):window.innerWidth<=600;
      dialog.querySelector('.hs-large-title').textContent=`${index+1} / ${tabs.length}　${f.title}`;
      dialog.querySelector('.hs-notice').hidden=true;
      area.innerHTML=photo(f);
      dialog.querySelector('.hs-caption').textContent=f.hint;
      dialog.querySelector('.hs-large-credit').innerHTML=credit(f);
      resizePhoto(big);
    }
    function large(trigger){
      dialog=document.createElement('dialog');
      dialog.className='hs-zoom';
      dialog.setAttribute('aria-label',p.ch.tool.name+' 操作图解');
      dialog.innerHTML=`<div class="hs-zoom-body">
        <div class="hs-top"><strong class="hs-large-title" aria-live="polite"></strong>
          <button type="button" data-dismiss autofocus>${closeIcon}关闭</button></div>
        <div class="hs-scroll" tabindex="0"></div>
        <div class="hs-notice" hidden>当前显示小图，请打开高清图文手册。</div>
        <p class="hs-caption"></p><div class="hs-large-credit"></div>
        <div class="hs-transport"><button type="button" data-turn="-1">← 上一张</button>
          <button type="button" data-scale>放大细节</button><button type="button" data-turn="1">下一张 →</button></div>
      </div>`;
      root.append(dialog);
      dialog.addEventListener('click',e=>{
        const b=e.target.closest('button');
        if(e.target===dialog||b?.hasAttribute('data-dismiss'))dialog.close();
        else if(b?.hasAttribute('data-turn'))select(index+Number(b.dataset.turn));
        else if(b?.hasAttribute('data-scale')||e.target.closest('.hs-picture'))
          resizePhoto(!dialog.querySelector('.hs-scroll').classList.contains('hs-actual'));
      });
      dialog.addEventListener('keydown',e=>{
        if(e.key!=='ArrowLeft'&&e.key!=='ArrowRight')return;
        if(e.target.closest('.hs-actual'))return;
        e.preventDefault();
        select(index+(e.key==='ArrowLeft'?-1:1));
      });
      const active=dialog;
      function fit(){
        if(dialog===active)resizePhoto(active.querySelector('.hs-scroll').classList.contains('hs-actual'));
      }
      window.addEventListener('resize',fit);
      dialog.addEventListener('close',()=>{
        window.removeEventListener('resize',fit);
        active.remove();
        if(dialog!==active)return;
        dialog=null;
        const returnTo=trigger.isConnected?trigger:gallery.querySelector('[data-large]');
        // A close event is queued. Leave the focus alone if the reader has
        // already followed a step link before that event was delivered.
        if(returnTo.isConnected&&document.activeElement===document.body)returnTo.focus({preventScroll:true});
      },{once:true});
      dialog.showModal();
      updateDialog();
    }
    gallery.addEventListener('click',e=>{
      const b=e.target.closest('button');
      if(!b)return;
      if(b.hasAttribute('data-frame'))select(Number(b.dataset.frame));
      else if(b.hasAttribute('data-large'))large(b);
      else if(b.hasAttribute('data-move')){
        select(index+Number(b.dataset.move));
        if(b.disabled||b.hidden)steps[index].focus({preventScroll:true});
      }
      else if(b.hasAttribute('data-check')){
        const checks=root.querySelector('.hm-checks');
        checks.focus({preventScroll:true});
        checks.scrollIntoView({block:'center'});
      }
      else if(b.hasAttribute('data-to-step')){
        const step=steps[Number(b.dataset.toStep)-1];
        step.focus({preventScroll:true});
        step.scrollIntoView({block:'center'});
      }
    });
    gallery.querySelector('.hs-options').addEventListener('keydown',e=>{
      const i={ArrowRight:index+1,ArrowLeft:index-1,Home:0,End:tabs.length-1}[e.key];
      if(!Number.isInteger(i))return;
      e.preventDefault();select(i,true);
    });
    root.querySelector('.hm-steps').addEventListener('click',e=>{
      const b=e.target.closest('[data-show-frame]');
      if(!b)return;
      select(Number(b.dataset.showFrame),true);
      gallery.scrollIntoView({block:'start'});
    });
    return ()=>{if(dialog){dialog.close();dialog.remove();dialog=null}};
  }
  return {pages,sources,count,photo,thumbnail,credit,gallery,stepLinks,connect,fallback};
}
