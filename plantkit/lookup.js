// Database metadata only. The examples are local, and a search starts only on request.
(() => {
  const uni = 'https://www.uniprot.org/uniprotkb/';
  const pdb = 'https://www.rcsb.org/';
  const endpoint = 'https://rest.uniprot.org/uniprotkb/search';
  const species = [
    ['3702','拟南芥'], ['4530','水稻'], ['3847','大豆'], ['3880','蒺藜苜蓿'],
    ['4577','玉米'], ['33090','绿色植物'], ['','全部物种']
  ];
  const examples = [
    {gene:'BAK1',acc:'Q94F62',note:'别名 SERK3、ELG',locus:'AT4G33430',pdb:'8WEC',label:'MIK2、BAK1 与 SCOOP12 复合物'},
    {gene:'MIK2',acc:'Q8VZG8',note:'SCOOP 小肽受体',locus:'AT4G08850',pdb:'8WEB',label:'MIK2 胞外结构域'},
    {gene:'SPY',acc:'Q96301',note:'SPINDLY',locus:'AT3G11540',pdb:'7Y4I',label:'SPINDLY 与 GDP 复合物'}
  ];
  const fields = 'accession,id,reviewed,protein_name,gene_names,organism_name,cc_function,xref_pdb';
  const pdbPattern = /^(?:[1-9][A-Z0-9]{3}|PDB_[A-Z0-9]{8})$/;
  const action = (mode, value, text, className='link') =>
    `<button type="button" class="${className}" data-lk="${mode}" data-value="${esc(value)}">${esc(text)}</button>`;
  const distinct = values => [...new Set(values.filter(Boolean))];
  function copyButton(value) {
    return `<button type="button" class="lk-copy" data-lk="copy" data-value="${esc(value)}" title="复制编号" aria-label="复制 ${esc(value)}">${icon('copy')}</button>`;
  }
  function uniQuery(value, taxon) {
    // Keep the query language out of free text. Parse UniProt accessions and entry names separately.
    let term;
    if (/^(?:[OPQ][0-9][A-Z0-9]{3}[0-9]|[A-NR-Z][0-9](?:[A-Z][A-Z0-9]{2}[0-9]){1,2})$/i.test(value)) {
      term = 'accession:' + value.toUpperCase();
    } else if (/^[a-z0-9]{1,10}_[a-z0-9]{1,5}$/i.test(value)) {
      term = 'id:' + value.toUpperCase();
    } else {
      const phrase = '"' + value.replace(/["\\]/g,' ').trim() + '"';
      term = (/\s/.test(value) ? '' : 'gene_exact:' + phrase + ' OR ') + 'protein_name:' + phrase;
    }
    return '(' + term + ')' + (taxon ? ' AND taxonomy_id:' + taxon : '');
  }
  function protein(row) {
    const acc = row.primaryAccession, desc = row.proteinDescription || {}, genes = row.genes || [];
    const title = desc.recommendedName?.fullName?.value || desc.submissionNames?.[0]?.fullName?.value || row.uniProtkbId;
    const names = distinct(genes.map(g=>g.geneName?.value));
    const aliases = distinct(genes.flatMap(g=>[...g.synonyms||[],...g.orderedLocusNames||[]].map(n=>n.value)));
    const organism = row.organism?.scientificName || '';
    const reviewed = row.entryType?.includes('Swiss-Prot');
    const summary = (row.comments||[]).filter(c=>c.commentType==='FUNCTION').flatMap(c=>c.texts||[]).map(t=>t.value).join(' ');
    const records = distinct((row.uniProtKBCrossReferences||[]).filter(r=>r.database==='PDB' && pdbPattern.test(r.id)).map(r=>r.id));
    const text = names[0] || title || acc;
    const query = '"' + text.replace(/"/g,'') + '"' + (organism?' AND "'+organism.replace(/"/g,'')+'"':'');
    const links = records.map(code=>action('structure',code,code,'lk-code'));
    return `<article class="lk-record">
      <div class="lk-id">
        <strong>${esc(names.join(' / ') || row.uniProtkbId || acc)}</strong>
        <div>${external(uni+encodeURIComponent(acc)+'/entry',acc)} ${copyButton(acc)}</div>
        <span class="lk-kind ${reviewed?'lk-checked':''}">${reviewed?'人工审阅':'未经人工审阅'}</span>
      </div>
      <div class="lk-body">
        <h3>${esc(title)}</h3>
        <p class="lk-meta"><i>${esc(organism)}</i>${aliases.length?'　·　别名及位点 '+esc(aliases.join('、')):''}</p>
        ${summary?`<details><summary>功能注释 · UniProt 原文</summary><p lang="en">${esc(summary)}</p></details>`:'<p class="lk-meta">该记录暂无功能注释。</p>'}
        ${links.length?`<div class="lk-codes"><span>实验结构</span>${links.slice(0,6).join('')}${links.length>6?`<details><summary>其余 ${links.length-6} 个</summary><div class="lk-codes">${links.slice(6).join('')}</div></details>`:''}</div>`:''}
        <div class="lk-actions">${action('paper',query,'检索相关文献')}${external(uni+encodeURIComponent(acc)+'/entry','UniProt 记录')}<a href="#manual/pymol" data-guide="pymol">分子绘图与教程 →</a></div>
      </div>
    </article>`;
  }
  function structure(code, data) {
    const citation = data.rcsb_primary_citation || {};
    const pubmed = citation.pdbx_database_id_PubMed || data.rcsb_entry_container_identifiers?.pubmed_id;
    const doi = citation.pdbx_database_id_DOI;
    const metadata = [citation.journal_abbrev, citation.year, doi].filter(Boolean);
    const resolution = data.rcsb_entry_info?.resolution_combined?.[0];
    const method = data.exptl?.map(x=>x.method).join(' / ');
    const date = data.rcsb_accession_info?.initial_release_date?.slice(0,10);
    const firstAssembly = data.rcsb_entry_container_identifiers?.assembly_ids?.[0] || '1';
    const imageCode = code.startsWith('PDB_')?code.toLowerCase():'pdb_0000'+code.toLowerCase();
    const image = `https://cdn.rcsb.org/images/structures/pdb/${imageCode}_assembly-${encodeURIComponent(firstAssembly)}.jpeg`;
    const viewer = pdb+'3d-view/'+code;
    return `<article class="lk-record lk-structure">
      <a class="lk-image" target="_blank" rel="noopener noreferrer" href="${viewer}" aria-label="在 RCSB 查看 ${code} 三维结构">
        <img src="${esc(image)}" alt="${code} 结构预览" referrerpolicy="no-referrer">
        <span>RCSB PDB · 组装体 ${esc(firstAssembly)}</span>
      </a>
      <div class="lk-body">
        <div class="lk-id"><strong>${code}</strong>${copyButton(code)}</div>
        <h3>${esc(data.struct?.title || data.struct_keywords?.pdbx_keywords || code)}</h3>
        <dl>${[['实验方法',method],['分辨率',resolution?resolution+' Å':''],['首次公开',date]].filter(pair=>pair[1]).map(([k,v])=>`<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>
        ${citation.title||metadata.length||pubmed?`<div class="lk-paper"><span>关联论文</span>
          <p>${esc(citation.title)}</p><div class="lk-meta">${esc(metadata.join(' · '))}</div>
          <div class="lk-actions">
            ${pubmed||doi?action('paper',String(pubmed||doi),'在站内查阅'):''}
            ${doi?external('https://doi.org/'+encodeURI(doi),'期刊原文'):''}
            ${pubmed?external('https://pubmed.ncbi.nlm.nih.gov/'+encodeURIComponent(pubmed)+'/','PubMed'):''}
          </div></div>`:''}
        <div class="lk-actions">${external(viewer,'查看三维结构','primary')}${external(pdb+'structure/'+code,'RCSB PDB 记录','ghost')}<a href="#manual/pymol" data-guide="pymol">分子绘图与教程 →</a></div>
      </div>
    </article>`;
  }

  window.mountLookup = function(container, {mode='protein',q='',run=false}={}) {
    const root = document.createElement('div');
    root.className = 'lookup';
    container.replaceChildren(root);
    const get = sel => root.querySelector(sel);
    const isPdb = mode==='structure';
    const source = isPdb?'RCSB PDB':'UniProt';
    const demo = examples.map(e=>`<article class="lk-demo">
      <div class="lk-demo-id">${action(mode,isPdb?e.pdb:e.gene,isPdb?e.pdb:e.gene,'lk-call')}
      <span>${esc(isPdb?e.label:e.note)}</span></div>
      <div class="lk-meta">${isPdb?'拟南芥 · X 射线晶体学':e.locus+' · '+e.acc}</div>
      <div class="lk-actions">${action(mode,isPdb?e.pdb:e.gene,isPdb?'查看结构':'查看注释')}
        ${isPdb?action('protein',e.acc,e.gene+' 蛋白'):action('structure',e.pdb,'结构 '+e.pdb)}</div>
      </article>`).join('');
    root.innerHTML = `<div class="lk-top">
      <h1>蛋白与结构</h1>
      <div class="lk-tabs" role="group" aria-label="数据库查询">
        <button data-lk="protein" aria-pressed="${!isPdb}">蛋白信息</button>
        <button data-lk="structure" aria-pressed="${isPdb}">结构速查</button>
      </div></div>
      <div class="lk-form">
        <form role="search" aria-label="${source} 查询">
          ${isPdb?'':`<select class="field" aria-label="物种">${species.map(([id,name])=>`<option value="${id}">${name}</option>`).join('')}</select>`}
          <input class="field" type="search" aria-label="${isPdb?'PDB 编号':'基因、蛋白或 UniProt 编号'}" autocomplete="off" spellcheck="false" maxlength="160"
            value="${esc(q)}" placeholder="${isPdb?'PDB 编号，如 8WEC':'基因名、蛋白名或编号'}">
          <button type="submit" class="primary">${icon('search')}查询</button>
        </form>
        <div class="lk-help"><span>${isPdb?'支持四位编号和以 pdb_ 开头的完整编号。':'可用英文名称、UniProt 编号、别名或位点检索。'}</span>
          ${external(isPdb?pdb:uni,source+' 官网')}</div>
      </div>
      <div class="lk-feedback" role="status" aria-live="polite"></div>
      <div class="lk-results"></div>
      <div class="lk-more"></div>
      <div class="lk-examples"><h2>拟南芥示例</h2><div class="lk-grid">${demo}</div></div>`;
    const input=get('input'), select=get('select'), output=get('.lk-results'), message=get('.lk-feedback');
    const more=get('.lk-more'), demos=get('.lk-examples');
    let current,alive=true,cursor='',loaded=0;
    function reset() {
      current?.abort();current=null;
      cursor='';loaded=0;
      message.replaceChildren();output.replaceChildren();more.replaceChildren();demos.hidden=false;
      output.removeAttribute('aria-busy');
    }
    function notify(label,actions='',busy=false){
      message.innerHTML=`<span ${busy?'class="lk-busy"':''}>${esc(label)}</span>${actions}`;
    }
    async function search(next=false) {
      if(!next)reset();
      const text=input.value.trim().replace(/\s+/g,' ');
      if(!text){input.focus();notify(isPdb?'请填写 PDB 编号。':'请填写蛋白名称、基因名或 UniProt 编号。');return}
      const code=text.toUpperCase().replace(/^PDB_0000(?=[1-9][A-Z0-9]{3}$)/,'');
      if(isPdb&&!pdbPattern.test(code)){notify('请核对 PDB 编号，例如 8WEC 或 pdb_00008wec。');return}
      const query=isPdb?'':uniQuery(text,select.value);
      const args=new URLSearchParams({query,fields,size:6,format:'json'});
      if(next&&cursor)args.set('cursor',cursor);
      const url=isPdb?'https://data.rcsb.org/rest/v1/core/entry/'+code:endpoint+'?'+args;
      const direct=external(isPdb?pdb+'structure/'+code:uni+'?query='+encodeURIComponent(query),'在 '+source+' 打开');
      more.replaceChildren();
      demos.hidden=true;
      output.setAttribute('aria-busy','true');
      notify('正在查询 '+source+'…',direct,true);
      const controller=current=new AbortController();
      const timer=setTimeout(()=>controller.abort(),18000);
      try{
        const response=await fetch(url,{signal:controller.signal});
        if(current!==controller||!alive)return;
        if(isPdb&&response.status===404){notify('未找到 '+code+'，请核对结构编号。',direct);demos.hidden=false;return}
        if(response.status===400){notify('无法识别检索条件，请检查编号或换用英文关键词。',direct);demos.hidden=false;return}
        if(!response.ok)throw Error();
        const data=await response.json();
        if(current!==controller||!alive)return;
        if(isPdb){
          message.replaceChildren();
          output.innerHTML=structure(code,data);
          return;
        }
        if(!Array.isArray(data.results))throw Error();
        const rows=data.results;
        if(!rows.length&&!loaded){
          notify('没有匹配的记录，请更换名称或物种。',select.value?action('any','','查询全部物种')+direct:direct);
          demos.hidden=false;return;
        }
        output.insertAdjacentHTML('beforeend',rows.map(protein).join(''));
        loaded+=rows.length;
        const total=Number(response.headers.get('X-Total-Results'));
        notify(`${total?'共 '+total.toLocaleString('zh-CN')+' 条，':''}已显示 ${loaded} 条${select.value?' · '+select.selectedOptions[0].textContent:''}`,direct);
        const rel=response.headers.get('Link')?.match(/<([^>]+)>;\s*rel="next"/);
        cursor=rel?new URL(rel[1]).searchParams.get('cursor'):'';
        if(cursor&&rows.length)more.innerHTML=action('more','','加载更多','ghost');
      }catch{
        if(current!==controller||!alive)return;
        notify(`暂时无法连接 ${source}。${next?'已保留前面的结果。':''}`,action(next?'more':'retry','','重试')+direct);
        demos.hidden=next;
      }finally{
        clearTimeout(timer);
        if(current===controller){current=null;output.removeAttribute('aria-busy')}
      }
    }
    output.addEventListener('error',e=>{
      if(e.target.matches('img')){
        e.target.hidden=true;
        e.target.nextElementSibling.textContent='预览加载失败，可在 RCSB 查看三维结构。';
      }
    },true);
    get('form').onsubmit=e=>{e.preventDefault();search()};
    input.oninput=reset;
    if(select)select.onchange=()=>input.value.trim()?search():reset();
    root.onclick=async e=>{
      const b=e.target.closest('[data-lk]');
      if(!b)return;
      const {lk,value}=b.dataset;
      if(lk==='copy'){
        try{await navigator.clipboard.writeText(value);if(alive)toast('已复制 '+value)}
        catch{
          const field=document.createElement('input');
          field.className='field lk-manual';field.readOnly=true;field.value=value;field.setAttribute('aria-label','手动复制编号');
          b.replaceWith(field);field.select();
        }
      } else if(lk==='more')search(true);
      else if(lk==='retry')search();
      else if(lk==='any'){select.value='';search()}
      else if(lk===mode){
        if(!value)return;
        if(select)select.value='3702';
        input.value=value;search();
      } else window.plantSearch(lk,value||'');
    };
    if(run&&input.value.trim())search();
    return ()=>{alive=false;current?.abort();root.remove()};
  };
})();
