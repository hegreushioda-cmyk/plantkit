(() => {
  const prefsKey='plantkit:news:prefs:v1', subsKey='plantkit:news:subs:v1';
  const directions=['植物分子生物学','生物固氮','根瘤共生','植物信号传递','植物小肽与受体','蛋白质结构生物学','酶学与作用机制','AI 辅助科研'];
  const categories=['科研进展','同行动态','AI 科研','学术机会','蛋白结构','专题'];
  const weightLabels=['研究方向','关键词与期刊','关注对象','时间新近度','来源与证据'];
  const weights=[35,20,20,15,10];
  const roles={person:'学者',lab:'课题组',institution:'机构'};
  const aliases=[
    ['SCREW','CTNIP'],['NUT','HSL3'],['BAK1','SERK3','ELG'],['SPY','SPINDLY'],
    ['华中农业大学','华农','Huazhong Agricultural University','HZAU']
  ];
  const context=/arabidopsis|phytocytokine|brassinosteroid|glycosyltransferase|\bplant[s]?\b|\bpeptides?\b|receptor kinase|拟南芥|植物|小肽|糖基转移酶/i;
  const ambiguous=new Set(['SCREW','NUT','ELG','SPY']);
  const normalize=value=>String(value??'').normalize('NFKC').trim().toLowerCase().replace(/\s+/g,' ');
  const reLiteral=value=>value.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  function hasTerm(value,term){
    const pattern=reLiteral(normalize(term));
    if(!pattern)return false;
    if(/[^\x00-\x7f]/.test(pattern))return normalize(value).includes(normalize(term));
    const family=aliases[0].includes(term.toUpperCase())?'\\d*':'';
    return new RegExp('(?:^|[^a-z0-9_])'+pattern+family+'(?=$|[^a-z0-9_])','i').test(normalize(value));
  }
  function matches(value,term){
    const group=aliases.find(terms=>terms.some(alias=>normalize(alias)===normalize(term)));
    return (group||[term]).some(alias=>{
      if(!ambiguous.has(alias))return hasTerm(value,alias);
      const suffix=alias==='SCREW'?'\\d*':'';
      const scientific=new RegExp('(?:^|[^A-Za-z0-9_])'+alias+suffix+'(?=$|[^A-Za-z0-9_])');
      return context.test(value)&&scientific.test(String(value).normalize('NFKC'));
    });
  }
  const orcid=value=>String(value??'').trim().replace(/^https?:\/\/orcid\.org\//i,'').toUpperCase();
  const validOrcid=value=>{
    if(!/^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/.test(value))return false;
    const digits=value.replaceAll('-','');
    let sum=0;
    for(const digit of digits.slice(0,-1))sum=(sum+Number(digit))*2%11;
    const check=(12-sum)%11;
    return digits.at(-1)===(check===10?'X':String(check));
  };
  function sameInstitution(actual,expected){
    if(!expected||!actual)return false;
    const family=aliases[4];
    if(family.some(a=>normalize(a)===normalize(expected)))return family.some(a=>hasTerm(actual,a));
    return hasTerm(actual,expected);
  }
  function matchEntity(entity,identities){
    let best='';
    for(const person of identities){
      if(entity.kind==='institution'){
        if(sameInstitution(person.institution,entity.name))return '机构匹配';
        continue;
      }
      if(entity.orcid&&person.orcid){
        if(orcid(person.orcid)!==entity.orcid)continue;
        if(sameInstitution(person.institution,entity.institution))return 'ORCID 与机构核验';
        best='ORCID 核验';
        continue;
      }
      const names=[entity.name,...(entity.aliases||[])];
      if(!best&&names.some(name=>normalize(name)===normalize(person.name))&&sameInstitution(person.institution,entity.institution))
        best='姓名与机构匹配';
    }
    return best;
  }
  const defaults={
    school:'华中农业大学',directions:directions.slice(0,7),keywords:[],journals:[],categories:categories.slice(),weights
  };
  const starter=[
    {kind:'lab',name:'徐曙彤课题组',aliases:['Shutong Xu','徐曙彤'],institution:'华中农业大学',orcid:'0000-0002-9894-1735'},
    {kind:'person',name:'Cyril Zipfel',institution:'University of Zurich'},
    {kind:'institution',name:'John Innes Centre'}
  ];
  const parse=value=>{try{return JSON.parse(value)}catch{return null}};
  function read(key){
    try{return parse(localStorage.getItem(key))}catch{return null}
  }
  const strings=values=>Array.isArray(values)?[...new Set(values.filter(v=>typeof v==='string'&&v.trim()).map(v=>v.trim().slice(0,120)))].slice(0,50):[];
  const bounded=value=>Math.max(0,Math.min(100,Math.round(Number(value)||0)));
  function preferences(value={}){
    return {
      school:typeof value.school==='string'?value.school.slice(0,120):defaults.school,
      directions:strings(value.directions??defaults.directions).filter(v=>directions.includes(v)),
      keywords:strings(value.keywords),journals:strings(value.journals),
      categories:strings(value.categories??defaults.categories).filter(v=>categories.includes(v)),
      weights:weights.map((initial,i)=>bounded(value.weights?.[i]??initial))
    };
  }
  const entityKey=entity=>[entity.kind,entity.orcid||normalize(entity.name),entity.orcid?'':normalize(entity.institution)].join('|');
  function entities(values){
    const unique=new Map();
    for(const value of (Array.isArray(values)?values:starter)){
      if(!value||!Object.hasOwn(roles,value.kind)||typeof value.name!=='string'||!value.name.trim())continue;
      const id=orcid(value.orcid);
      const entity={kind:value.kind,name:value.name.trim().slice(0,120),institution:String(value.institution||'').trim().slice(0,120),
        orcid:validOrcid(id)?id:'',aliases:strings(value.aliases)};
      unique.set(entityKey(entity),entity);
    }
    return [...unique.values()].slice(0,75);
  }
  let prefs=preferences(read(prefsKey)||{}),following=entities(read(subsKey));
  function save(key,value){
    try{localStorage.setItem(key,JSON.stringify(value))}
    catch{toast('浏览器未允许保存，当前设置仅在本页有效');}
    dispatchEvent(new Event('plantkit:news:preferences'));
  }
  function setPrefs(changes){
    prefs=preferences({...prefs,...changes});save(prefsKey,prefs);
  }
  function setEntities(list){
    following=entities(list);save(subsKey,following);
  }
  function normalizedWeights(values){
    const total=values.reduce((sum,value)=>sum+value,0);
    return (total?values:weights).map(value=>value/(total||100));
  }
  if(typeof window!=='undefined')window.addEventListener('storage',event=>{
    if(event.key!==prefsKey&&event.key!==subsKey&&event.key!==null)return;
    prefs=preferences(read(prefsKey)||{});following=entities(read(subsKey));
    dispatchEvent(new Event('plantkit:news:preferences'));
    const root=document.querySelector('#subscriptionsPage');
    if(!root.hidden)mount(root);
  });
  const split=value=>strings(value.split(/[,，;；\n]/));
  const checks=(name,labels,chosen)=>'<div class="mp-check-grid">'+labels.map(label=>
    `<label class="mp-check-option"><input type="checkbox" name="${name}" value="${esc(label)}" ${chosen.includes(label)?'checked':''}>${esc(label)}</label>`).join('')+'</div>';
  function mount(root){
    root.innerHTML=`<div class="mp-subs-page">
      <header class="mp-masthead"><div class="mp-mast-left"><h1 class="mp-mast-title">关注与个性化</h1></div>
        <a class="mp-action-outline" href="#portal" data-page="portal">${icon('arrow')}返回首页</a></header>
      <div class="mp-subs-grid">
        <section class="mp-panel-sheet"><h2>推荐设置</h2>
          <form id="mpPrefs" class="mp-form-grid">
            <label>所属学校 <input class="field" name="school" maxlength="120" value="${esc(prefs.school)}"></label>
            <label>关注关键词 <input class="field" name="keywords" value="${esc(prefs.keywords.join('，'))}" placeholder="用逗号分隔"></label>
            <label>关注期刊 <input class="field" name="journals" value="${esc(prefs.journals.join('，'))}" placeholder="如 The Plant Cell"></label>
            <fieldset><legend>重点研究方向</legend>${checks('directions',directions,prefs.directions)}</fieldset>
            <fieldset><legend>感兴趣的资讯类型</legend>${checks('categories',categories,prefs.categories)}</fieldset>
            <fieldset><legend>推荐排序权重</legend><div class="mp-weight-sliders">
              ${weightLabels.map((label,i)=>`<label class="mp-weight-row"><span>${label}</span><input name="weight" type="range" min="0" max="100" value="${prefs.weights[i]}"><output></output></label>`).join('')}
            </div></fieldset>
          </form>
        </section>
        <section class="mp-panel-sheet"><h2>追踪对象</h2>
          <form id="mpAddFollow" class="mp-form-grid">
            <label>类型 <select name="kind" class="field">${Object.entries(roles).map(([value,label])=>`<option value="${value}" ${value==='lab'?'selected':''}>${label}</option>`).join('')}</select></label>
            <label>名称 <input class="field" name="name" required maxlength="120"></label>
            <label>所属机构 <input class="field" name="institution" maxlength="120"></label>
            <label>ORCID <input class="field" name="orcid" placeholder="0000-0000-0000-0000" maxlength="60"></label>
            <label>别名 <input class="field" name="aliases" placeholder="用逗号分隔" maxlength="200"></label>
            <button class="mp-action-solid" type="submit">${icon('plus')}添加关注</button>
          </form>
          <div class="mp-sub-list"></div>
          <details class="mp-aliases"><summary>用于检索的同义词</summary>
            <ul>${aliases.map(group=>`<li>${esc(group.join(' ↔ '))}</li>`).join('')}</ul>
          </details>
        </section>
      </div></div>`;
    const form=root.querySelector('#mpPrefs'), add=root.querySelector('#mpAddFollow'), list=root.querySelector('.mp-sub-list');
    function renderList(){
      list.innerHTML=following.map(entity=>`<article class="mp-sub-row"><div><strong>${esc(entity.name)}</strong>
        <div class="mp-sub-meta">${esc([roles[entity.kind],entity.institution,entity.orcid].filter(Boolean).join(' · '))}</div>
        </div><button type="button" class="mp-text-action" data-remove-follow="${esc(entityKey(entity))}">取消关注</button></article>`).join('')||'<p>暂未关注课题组、学者或机构。</p>';
    }
    const outputs=[...form.querySelectorAll('output')];
    function updateWeights(){
      normalizedWeights(prefs.weights).forEach((weight,i)=>{outputs[i].value=new Intl.NumberFormat('zh-CN',{style:'percent',maximumFractionDigits:1}).format(weight);});
    }
    function update(){
      const data=new FormData(form);
      setPrefs({school:data.get('school').trim(),keywords:split(data.get('keywords')),journals:split(data.get('journals')),
        categories:data.getAll('categories'),directions:data.getAll('directions'),weights:data.getAll('weight')});
      updateWeights();
    }
    form.oninput=update;form.onsubmit=event=>{event.preventDefault();update();};
    add.elements.orcid.oninput=()=>add.elements.orcid.setCustomValidity('');
    add.onsubmit=event=>{
      event.preventDefault();
      const value=Object.fromEntries(new FormData(add));
      value.orcid=orcid(value.orcid);
      if(value.orcid&&!validOrcid(value.orcid)){
        add.elements.orcid.setCustomValidity('请输入有效的 ORCID');add.elements.orcid.reportValidity();return;
      }
      if(!value.name.trim()||following.length>=75){toast('请填写名称，最多可关注 75 项');return;}
      value.aliases=split(value.aliases);
      setEntities([...following,value]);add.reset();renderList();add.elements.name.focus();
    };
    list.onclick=event=>{
      const button=event.target.closest('[data-remove-follow]');
      if(button){
        setEntities(following.filter(entity=>entityKey(entity)!==button.dataset.removeFollow));
        renderList();add.elements.name.focus();
      }
    };
    renderList();updateWeights();
  }
  globalThis.PlantSubscriptions={
    directions,categories,aliases,matches,validOrcid,matchEntity,entityKey,normalizedWeights,
    preferences:()=>prefs,following:()=>following,mount
  };
})();
