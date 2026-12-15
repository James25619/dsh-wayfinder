import { Pilot, diskBridge, rootOf, fitNumber, clip, byId, editable, pathTo, errorMessage } from './engine.js'
import { stageLabel } from './refine.js'
import { diagram, traceMarkdown, findNodes } from './trace.js'
const glyphs={
 search:'M20 20l-5-5M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0',prev:'M6 15l6-6 6 6',paper:'M5 3h10l4 4v14H5zM8 11h8M8 15h7M14 3v5h5',
 tree:'M5 6v13m0-7h5c5 0 2-7 7-7M5 12h5c5 0 2 7 7 7M3 3h4v4H3z M17 3h4v4h-4z M17 17h4v4h-4z',
 up:'M5 19 19 5M6 5h13v13',plus:'M12 5v14M5 12h14',minus:'M5 12h14',close:'M5 5l14 14M19 5 5 19',
 run:'M5 4 20 12 5 20Z',pause:'M8 5v14M16 5v14',stop:'M5 5h14v14H5z',reset:'M3 11a9 9 0 1 1 2 7M3 4v7h7',
 fit:'M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5',loc:'M12 2v4m0 12v4M2 12h4m12 0h4M5 12a7 7 0 1 0 14 0 7 7 0 1 0-14 0M10 12h4',
 send:'M4 12h15m-6-6 6 6-6 6',export:'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',down:'M6 9l6 6 6-6',
 target:'M20 12a8 8 0 1 1-8-8M16 12a4 4 0 1 1-4-4m0 4 9-9m-5 1v4h4',
 fork:'M6 4v16M6 14c0-5 12 0 12-9M15 7l3-3 3 3M3 17l3 3 3-3',
 check:'M4 12l5 5L20 6',clock:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l3 2',
 folder:'M3 5h7l2 3h9v11H3z',back:'M19 12H5l6-6m-6 6 6 6'
}
const icon=(key,size=16)=>`<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${glyphs[key]}"/></svg>`
const esc=s=>String(s??'').replace(/[&<>"']/g,x=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[x]))
const labels={root:'项目目标',pending:'执行中',progress:'推进',pivot:'换方向',done:'已达成',blocked:'待处理',unrated:'待复核',error:'异常',stopped:'已停止',ready:'待开始',running:'推进中',limit:'到达上限',paused:'已暂停',review:'待同步'}
const dt=t=>new Date(t).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false})
const btn=(key,which,title,css='ic')=>`<button type="button" data-act="${key}" class="${css}" title="${title}" aria-label="${title}">${icon(which)}</button>`
function download(p,id){
  const body=id?traceMarkdown(p,id):JSON.stringify({schema:1,project:p},null,2)
  const blob=new Blob([body],{type:id?'text/markdown;charset=utf-8':'application/json'})
  const url=URL.createObjectURL(blob),a=document.createElement('a')
  a.href=url;a.download='方向树-'+p.goal.slice(0,25).replace(/[<>:"/\\|?*\n\r]+/g,'-')+(id?'-路线'+p.nodes.findIndex(n=>n.id===id)+'.md':'.json')
  a.click();setTimeout(()=>URL.revokeObjectURL(url),1500)
}
const art=`<div class="intro"><svg viewBox="0 0 440 218" aria-hidden="true"><g fill="none" stroke-width="2.2">
  <path d="M54 109 C120 109 93 52 168 52 H250 C305 52 311 108 379 108" stroke="var(--green)"/>
  <path d="M54 109 C116 109 103 167 168 167 H232 M245 52 C292 52 301 21 341 21" stroke="var(--line2)" stroke-dasharray="5 5"/></g>
  <g fill="var(--bg)" stroke="var(--line2)" stroke-width="1.3"><circle cx="232" cy="167" r="8"/><circle cx="341" cy="21" r="5"/>
  <rect x="144" y="29" width="105" height="46" rx="11"/><rect x="112" y="143" width="87" height="46" rx="11"/></g>
  <path d="M160 47h32m-32 11h67M127 161h34m-34 11h54" stroke="var(--line2)" stroke-width="4" stroke-linecap="round"/>
  <circle cx="55" cy="109" r="22" fill="var(--ink)"/><path d="M47 109h15m-6-6 6 6-6 6" stroke="var(--canvas)" stroke-width="2.4" fill="none"/>
  <circle cx="379" cy="108" r="30" fill="var(--mint)"/><circle cx="379" cy="108" r="18" fill="var(--green)"/><path d="M371 108l5 5 10-11" stroke="white" stroke-width="2.5" fill="none"/></svg>
  <h2>让 DSH 自己选下一步</h2>
  <p>给出目标和轮次上限，DSH 会逐轮执行并验证结果。<br>你可以回到任意节点，沿另一条路线继续。</p></div>`
function refineControl(s){
  return `<div class="polish">
    <label class="modeLabel" for="refine"><span class="orb" aria-hidden="true">∞</span>
      <span><b>持续打磨</b><small>执行后用新会话独立复查</small></span>
      <input type="checkbox" id="refine" role="switch" ${s.refine?'checked':''} aria-label="持续打磨"></label>
    <div class="optAudit" ${s.refine?'':'hidden'}>
      <div class="setting"><label for="boost">复查时增强推理</label><input type="checkbox" id="boost" role="switch" ${s.boost?'checked':''}></div>
      <p id="refineHint">${refineHint(s.limit,s.boost)}</p>
    </div></div>`
}
function refineHint(limit,boost){
  return (limit===1?'只有 1 轮可执行任务，提交成果后需手动复查。':'复查和修正都计入总轮次，达到上限即停。')+
    (boost?'复查尝试使用模型最高推理档，可能增加耗时和用量。':'')
}
function auditPanel(n){
  if(n.stage!=='audit')return ''
  const checks=n.checks||[],passed=checks.filter(c=>c.passed).length
  return `<div class="auditBox"><div class="line"><b>独立复查</b><span>${checks.length?passed+' / '+checks.length+' 项通过':n.state==='pending'?'检查中':'无完整清单'}</span></div>
    <p class="muted">全新会话 · ${n.effort?'推理档位 '+esc(n.effort):'单独核验交付成果'}</p>
    ${checks.map((c,i)=>`<div class="criterion ${c.passed?'pass':'fail'}"><span>${c.passed?'✓':'!'}</span><div>
      <b>${esc(c.item||'验收项 '+(i+1))}</b><p>${esc(c.observed||'缺少观测记录')}</p></div></div>`).join('')}
    <button class="link" data-node="${esc(n.parent)}">${icon('back',13)}查看对应的执行成果</button></div>`
}
function nodeLabel(n,state,reviewed){
  if(n.stage==='brief'&&state==='pending')return '提炼目标'
  if(state==='candidate')return reviewed?'已提交':'待复查'
  if(n.stage==='audit'){
    if(state==='pending')return '独立复查中'
    if(state==='done')return '复查通过'
    if(state==='changes')return '待修正'
  }
  if(n.stage==='repair'&&state==='pending')return '修正复测'
  return labels[state]||'记录'
}

function settings(s,disable=false){
  return `<fieldset class="prefs" ${disable?'disabled':''}>
    ${refineControl(s)}
    <div class="setting"><label for="rounds">每批轮次</label><div class="count">
    ${btn('dec','minus','减少一轮','small')}<input id="rounds" aria-label="每批轮次" type="number" min="1" max="100" step="1" value="${s.limit}">${btn('inc','plus','增加一轮','small')}</div></div>
    <div class="setting"><label for="auto">效果不佳时自动换向</label><input type="checkbox" role="switch" id="auto" ${s.auto?'checked':''}></div>
    <div class="setting threshold" ${s.auto?'':'hidden'}><label for="threshold">换向阈值</label><input id="threshold" type="range" min="0" max="100" step="5" value="${s.threshold}"><b id="val">${s.threshold}</b></div>
    </fieldset>`
}

function mount(ctx){
  document.querySelector('#wayfinder-root')?.remove()
  document.querySelector('#wayfinder-entry')?.remove()
  const el=document.createElement('div');el.id='wayfinder-root';document.body.append(el)
  const dom=el.attachShadow({mode:'open'})
  dom.innerHTML=`<style>${SHEET}</style>
    <section class="page" hidden aria-label="方向树">
      <header><span class="brandmark">${icon('tree',19)}</span><b class="brand">方向树</b><span class="sep"></span>
      <div class="choice"><select id="projects" aria-label="切换项目"></select>${icon('down',14)}</div>
      <button class="new" data-act="new">${icon('plus',15)}<span>新项目</span></button>
      <span class="space"></span>
      ${btn('search','search','搜索节点 (Ctrl + F)')}${btn('reload','reset','刷新本地记录')}${btn('export','export','导出当前方向树 JSON')}
      <span class="sep"></span><button class="leave" data-act="close" title="关闭方向树（Esc），已启动的任务继续执行">${icon('close')}<span>返回对话</span></button></header>
      <div id="warn" hidden></div>
      <main>
      <section class="view"><div id="canvas" tabindex="0" aria-label="方向树画布。滚轮缩放，拖动平移。">
      <div id="layer"></div></div><div id="legend"></div>
      <div id="finder" role="search" hidden>${icon('search')}<input type="search" id="query" placeholder="关键词或 #节点号" aria-label="搜索方向、结果和验证依据" maxlength="100">
      <span id="hits" aria-live="polite"></span>${btn('prev','prev','上一个匹配项')}${btn('next','down','下一个匹配项')}${btn('hide-search','close','关闭搜索')}</div>
      <div id="tools">${btn('out','minus','缩小')}<button data-act="fit" id="scale" title="适应画布">100%</button>${btn('in','plus','放大')}<i></i>${btn('fit','fit','查看全树')}${btn('locate','loc','定位最新节点')}</div>
      <div id="tip">拖动平移 · 滚轮缩放 · 点选节点切换路线</div>
      <div id="blank"></div></section>
      <aside><div id="panel"></div></aside>
      </main><div id="toast" role="status" hidden></div>
    </section>`
  const $=s=>dom.querySelector(s)
  const page=$('.page'),view=$('#canvas'),layer=$('#layer'),panel=$('#panel')
  const entry=document.createElement('button')
  entry.id='wayfinder-entry';entry.type='button';entry.title='方向树 · 自主推进项目（Alt + Shift + D）'
  let pid='',pick='',creating=false,zoom=1,x=0,y=0,tree,fitNext=false,follow=true,toastTimer,drag,unmounted=false
  let hidden=new Set(),lastFocus=null,draft='',quick='',tabSource='',prefsDraft={limit:4,auto:true,threshold:60},manualView=false
  let criteria='',hits=[],newSearch=false,derive=false
  const api=new Pilot(ctx,diskBridge(),update,notify)
  const project=()=>api.db.projects.find(p=>p.id===pid)
  function notify(msg){
    if(unmounted)return
    const box=$('#toast');box.textContent=String(msg);box.hidden=false;clearTimeout(toastTimer)
    toastTimer=setTimeout(()=>box.hidden=true,5400)
    if(page.hidden)entry.title=String(msg)
  }
  function act(fn){
    Promise.resolve().then(fn).catch(err=>{notify(errorMessage(err));update('status')})
  }
  function locateEntry(){
    if(unmounted)return
    const pill=document.querySelector('.dsh-synapse-switch')
    const next=pill||document.body
    if(entry.parentElement!==next)next.append(entry)
    const dark=document.body.hasAttribute('data-ds-dark-theme')
    page.classList.toggle('dark',dark)
    const run=api.job&&api.job.id===project()?.id
    const current=project()
    const working=current?.run?.active&&byId(current,current.run.active)
    const action=run?(api.job.pause?'暂停中':working?.stage==='brief'?'提炼中':working?.stage==='audit'?'复查中':working?.stage==='repair'?'修正中':'推进中'):'方向树'
    const mode=String(dark)+'-'+action+'-'+!!pill
    if(entry.dataset.mode===mode)return
    entry.dataset.mode=mode
    entry.innerHTML=icon('tree',14)+'<span>'+action+'</span>'
    entry.style.cssText='-webkit-app-region:no-drag;display:inline-flex;gap:5px;align-items:center;justify-content:center;cursor:pointer;font:600 12px/1.2 "Segoe UI","Microsoft YaHei",sans-serif;white-space:nowrap;padding:6px 10px;min-height:27px;border:0;border-radius:10px;'+
      (run?'background:#087b68;color:white;':dark?'background:#143a36;color:#9ce5d1;':'background:#e1f4ee;color:#096654;')+
      (pill?'flex:none;':'position:fixed;z-index:199;right:clamp(154px,17vw,280px);top:calc(var(--dsh-frame-chrome-top,var(--dsh-frame-top-clearance,0px)) + 12px);box-shadow:0 2px 9px #11282622;border:1px solid #93bfad80;')
  }
  function show(){
    if(!page.hidden)return
    lastFocus=document.activeElement
    page.hidden=false;fitNext=!tree
    document.querySelector('.dsh-synapse-switch [data-view="dialog"]')?.click()
    locateEntry()
    if(!api.job)act(()=>api.load())
    else render()
    view.focus({preventScroll:true})
  }
  function close(){
    page.hidden=true
    if(lastFocus?.isConnected)lastFocus.focus({preventScroll:true})
  }
  function openSession(sid){
    if(!sid)return notify('这个节点还没有关联对话。')
    if(!api.list()[sid])return notify('关联的会话已归档、删除或仍在加载。')
    ctx.uiWorkspace.openSession(sid);close()
  }
  function switchProject(p){
    hideSearch()
    pid=p?.id||'';pick=p?.focus||'';creating=!p
    tree=null;fitNext=true;hidden.clear();follow=true;quick='';manualView=false
    render()
  }
  function update(what){
    if(unmounted)return
    locateEntry()
    if(what==='load'&&!creating) {
      const p=project()||api.db.projects.find(t=>t.id===api.db.last)||api.db.projects[0]
      if(!p||p.id!==pid){switchProject(p);return}
      if(!byId(p,pick))pick=p.focus
    }
    if(what==='node'&&follow&&project()){
      pick=project().focus;hidden.clear();quick=''
    }
    if(!page.hidden){
      render()
      if(what==='node'&&follow&&tree){
        if(!manualView&&fitScale()>=.78)fit()
        else center(false)
      }
    }
  }
  function render(){
    if(unmounted||page.hidden)return
    const p=project(),job=api.job
    const options=$('#projects'),warn=$('#warn')
    warn.hidden=!api.fault&&!api.busy
    warn.textContent=api.fault||'另一个窗口正在执行，本窗口只读。结束后点击刷新。'
    options.innerHTML=(creating?'<option value="">新项目</option>':'')+api.db.projects.map(q=>`<option value="${esc(q.id)}" ${!creating&&pid===q.id?'selected':''}>${esc(clip(q.goal,56))}</option>`).join('')
    options.disabled=!!job||api.loading||!api.db.projects.length
    $('[data-act="new"]').disabled=!!job||!!api.fault||api.busy||api.loading
    $('[data-act="export"]').disabled=!p||creating
    $('[data-act="search"]').disabled=!p||creating||api.loading
    $('[data-act="reload"]').disabled=!!job
    const blank=creating||!p||api.loading
    for(const s of ['#canvas','#legend','#tools','#tip'])$(s).hidden=blank
    $('#blank').hidden=!blank
    if(blank){
      hideSearch()
      $('#blank').innerHTML=api.loading?'正在读取本地记录…':art
      if(!api.loading)form()
      return
    }
    const current=byId(p,pick)||rootOf(p);pick=current.id
    const r=p.run,active=job?.id===p.id
    const live=byId(p,r?.active)
    const stageTitle=active&&live?.stage==='audit'?'复查中':active&&live?.stage==='repair'?'修正中':!active&&r?.phase==='limit'&&r.plan?.stage==='audit'?'待复查':''
    const phase=active?(job.pause?'paused':'running'):r?.active?'review':r?.phase==='running'?'paused':r?.phase||'ready'
    $('#legend').innerHTML=`<div class="status ${phase}"><i></i>${active&&job.pause?(job.stop?'停止中':'本轮后暂停'):stageTitle||labels[phase]||'待开始'}</div><span>${r?`本批 ${r.used} / ${r.limit} 轮`:p.limit+' 轮上限'}</span>${r?.refine?'<span class="polishLabel">∞ 持续打磨</span>':'<span>'+(p.nodes.length-1)+' 次尝试</span>'}`
    if(!$('#finder').hidden)searchState()
    draw(p)
    details(p,current,active)
    if(fitNext){fitNext=false;requestAnimationFrame(()=>{if(tree&&!page.hidden){fit();if(zoom<.60){zoom=.86;center(true)}}})}
  }
  function settingsValue(){
    return {refine:!!$('#refine')?.checked,boost:!!$('#boost')?.checked,limit:fitNumber($('#rounds')?.value,4,1,100),auto:!!$('#auto')?.checked,threshold:fitNumber($('#threshold')?.value,60,0,100)}
  }
  function form(){
    const main=api.current(),w=ctx.workspaces.list.getSnapshot().items||[]
    const space=w.find(x=>x.sessionIds?.includes(main?.id))
    const first=main&&!main.blank&&!main.running?'source':'local'
    const opts=[...(first==='source'?[['source','从当前对话分叉 · '+clip(main.displayTitle,34)]]:[]),
      ['local',main?.cwd?'新会话 · '+main.cwd:'新会话 · 当前默认目录'],...w.filter(x=>x.path).map(x=>['ws:'+x.workspaceId,x.title+' · '+x.path])]
    const origin=tabSource&&opts.some(o=>o[0]===tabSource)?tabSource:first
    panel.innerHTML=`<div class="scroll start"><div class="eyebrow">${icon('target',15)} 新建项目</div><h2>设定目标</h2>
      <div class="deriveRow" hidden><label for="derive">从当前对话提炼目标</label><input type="checkbox" role="switch" id="derive" aria-label="从当前对话提炼目标" ${derive?'checked':''}></div>
      <p class="muted" id="deriveHint" hidden>第一轮只提炼目标并计入总轮数。明确有未完成任务才会继续，闲聊或不确定时暂停。</p>
      <label for="goal">你希望最终交付什么？</label>
      <textarea id="goal" rows="3" maxlength="3000" placeholder="例如，优化本地网页加载速度。实测首屏小于 2 秒，保留现有功能，并附测试结果。">${esc(draft)}</textarea>
      <label for="criteria">验收标准 <small>选填</small></label>
      <textarea id="criteria" rows="2" maxlength="1200" placeholder="一行一项。留空可让 DSH 拟定验收要点。">${esc(criteria)}</textarea>
      <label for="source">开始位置</label><select id="source">${opts.map(([k,v])=>`<option value="${esc(k)}" ${origin===k?'selected':''}>${esc(v)}</option>`).join('')}</select>
      <p class="muted" id="sourceHint"></p>
      <div class="block"><h3>自动推进设置</h3>${settings(prefsDraft)}
      <p class="muted">每轮派发一次任务，使用 DSH 当前模型和工具。验收通过后提前结束。分数由 DSH 自评。</p></div>
      <p class="privacy">${icon('folder',15)}<span>分支仅切换对话上下文。文件由各分支共享，不会自动回滚。原有的权限确认仍然有效。</span></p>
      </div><footer><button class="primary" data-act="launch">${icon('run')}创建并推进</button><div class="inline"><button data-act="create">仅创建项目</button>${project()?'<button data-act="cancel-new">取消</button>':''}</div></footer>`
    panel._context={main,space,w}
    refreshSource()
    if(api.job||api.busy||api.fault)panel.querySelectorAll('button,input,textarea,select').forEach(b=>b.disabled=true)
  }
  function refreshSource(){
    const {main,w}=panel._context
    const src=$('#source').value
    const fromChat=src==='source'
    $('.deriveRow').hidden=!fromChat
    if(!fromChat){derive=false;$('#derive').checked=false}
    $('#deriveHint').hidden=!derive
    $('#goal').hidden=derive
    $('label[for="goal"]').hidden=derive
    if(derive){
      $('#refine').checked=true
      changedSettings()
    }
    $('#refine').disabled=derive
    $('#sourceHint').textContent=src==='source'?'复制到最后一个已结束的轮次，保留原会话。':(src==='local'?main?.cwd:w.find(q=>'ws:'+q.workspaceId===src)?.path)||'使用 DSH 默认位置。'
  }
  function details(p,n,active){
    const r=p.run,job=api.job,root=n.parent===null,can=editable(n),locked=!!api.busy||!!api.fault
    const recent=byId(p,r?.active)
    const planned=r?.plan?.pivotFrom===n.id
    const candidates=[...new Set([planned?r.plan.step:'',n.next,...(n.alternatives||[])].filter(Boolean))]
    const suggest=candidates.map((s,i)=>`<button class="option ${quick===s?'picked':''}" data-step="${esc(s)}">${icon(i?'fork':'send',14)}<span>${esc(s)}</span></button>`).join('')
    const note=(!active&&r?.active)?'上次运行未收尾。同步只读取原会话，不会重复发送。':n.id===p.focus?r?.notice:''
    const section=(title,text)=>text?`<h4>${title}</h4><p class="copy">${esc(text)}</p>`:''
    const resume=!active&&r&&!r.active&&r.plan&&r.used<r.limit&&['paused','running','error','blocked'].includes(r.phase)
    const canAudit=!active&&!r?.active&&can&&!root&&!p.derive&&!['audit','brief'].includes(n.stage)&&n.state!=='blocked'
    const earlier=p.nodes.some(a=>a.parent===n.id)
    const scrolling=panel.dataset.node===n.id?panel.querySelector('.scroll')?.scrollTop||0:0
    panel.dataset.node=n.id
    panel.innerHTML=`<div class="scroll">
      <div class="line"><span class="eyebrow">${icon(root?'target':'tree',15)} ${root?'项目目标':'节点 '+String(p.nodes.indexOf(n)).padStart(2,'0')}</span>
      <time>${dt(n.at)}</time></div>
      <h2>${esc(root?p.goal:n.direction)}</h2>
      <div class="line">${n.sid?`<button class="link" data-act="open">查看 DSH 对话 ${icon('up',13)}</button>`:''}
      ${!root?`<button class="link" data-act="markdown" title="仅导出从起点到当前节点的 Markdown 记录">${icon('paper',14)}导出此路线</button>`:''}</div>
      ${n.budget?`<p class="muted">${stageLabel(n)} · 所在批次第 ${Number(n.ordinal)} / ${Number(n.budget)} 轮</p>`:''}
      ${p.criteria?(root?section('验收标准',p.criteria):`<details><summary>验收标准</summary><p class="copy">${esc(p.criteria)}</p></details>`):''}
      ${root?`<p class="muted">${esc(n.summary||'从这个目标出发，保留每次尝试。')}</p><div class="folder">${icon('folder',14)}<span>${esc(p.cwd||'DSH 默认工作目录')}</span></div>`:''}
      ${auditPanel(n)}
      ${!p.criteria&&n.acceptance?section('DSH 拟定的验收要点',n.acceptance):''}
      ${n.artifact?`<details><summary>交付材料</summary><p class="copy">${esc(n.artifact)}</p></details>`:''}
      ${n.score!=null?`<div class="rating ${n.state}"><span>${n.stage==='audit'?'复查评分':'本轮自评'}</span><div class="meter"><i style="width:${fitNumber(n.score,0,0,100)}%"></i></div><strong>${fitNumber(n.score,0,0,100)}</strong><small>/ 100</small></div>`:''}
      ${!root?section(n.stage==='audit'?'复查结论':'执行结果',n.summary)+section('验证依据',n.evidence)+section('选择理由',n.reason)+section('原定方向',n.requested!==n.direction?n.requested:''):''}
      ${n.switchReason?`<p class="pivotnote">${icon('fork')} ${esc(n.switchReason)}</p>`:''}
      ${n.pivotFrom?`<button class="link" data-node="${esc(n.pivotFrom)}">${icon('back',14)} 查看换向前的尝试</button>`:''}
      ${note&&(!active||recent?.id===n.id)?`<p class="note">${esc(note)}</p>`:''}
      ${active&&recent?`<button class="secondary" data-act="live">${icon('up')} 查看运行与授权请求</button><p class="muted">返回对话后会继续推进。请保持 DSH 窗口开启。</p>`:''}
      ${canAudit&&n.state!=='candidate'?`<button class="link auditOnce" data-act="audit" ${locked?'disabled':''}>${icon('check',14)}单独复查此成果 · 1 轮</button>`:''}
      ${!active&&!r?.active&&can?`<div class="block" ${p.derive?'hidden':''}><h3>${earlier?'从这里另开路线':'下一步方向'}</h3>
      ${suggest}<textarea maxlength="600" id="step" rows="2" placeholder="留空让 DSH 选择，或输入新方向">${esc(quick)}</textarea>
      <p class="muted">${n.stage==='audit'?'将从对应的执行对话分叉，并带上复查反馈。':'新分支继承此处的对话，磁盘文件不会回滚。'}</p></div>`:''}
      ${!active&&!can&&!r?.active?`<button data-node="${esc(n.parent)}" class="secondary">${icon('back')}回到上个节点</button>`:''}
      ${!active&&!r?.active?`<div class="block"><div class="line"><h3>下批设置</h3><button class="link" data-act="save">保存设置</button></div>${settings(p,locked)}</div>`:''}
      </div>
      <footer>
      ${active?`<div class="inline"><button class="secondary" data-act="pause" ${job.pause?'disabled':''}>${icon('pause')}本轮后暂停</button><button data-act="stop" class="danger" ${job.stop?'disabled':''}>${icon('stop',14)}停止</button></div>`:
        r?.active?`<button class="primary" data-act="sync">${icon('reset')}同步结果</button>`:
        `${resume?`<button data-act="resume" class="secondary">${icon('run')}继续原批次 · 余 ${r.limit-r.used} 轮</button>`:''}
         ${canAudit&&n.state==='candidate'?`<button class="secondary auditOnce" data-act="audit">${earlier?'再次独立复查':'新会话独立复查'} · 1 轮</button>`:''}
         ${can?`<button class="primary" data-act="start">${icon(earlier?'fork':'run')}<span>${p.derive?'提炼目标并推进':n.state==='changes'?'按复查意见修正':earlier?'从此分支':root?'开始推进':'从此推进'}</span> · <span id="budget">${p.limit}</span> 轮</button>`:''}
         ${planned&&r.phase==='limit'?'<button class="link" data-act="retry-pivot">按建议从上个节点换向</button>':''}`}
      </footer>`
    panel.querySelector('.scroll').scrollTop=scrolling
    if(locked||(!active&&job))panel.querySelectorAll('footer button, [data-act="save"]').forEach(b=>b.disabled=true)
  }
  function draw(p){
    tree=diagram(p,hidden)
    const path=new Set(pathTo(p,pick).map(n=>n.id))
    const lines=[],cards=[],matches=new Set(hits)
    for(const [i,n] of p.nodes.entries()){
      if(!tree.pos.has(n.id))continue
      const z=tree.pos.get(n.id),par=tree.pos.get(n.parent)
      if(par){
        const X=par.x+244,Y=par.y+70
        if(z.under)lines.push(`<path class="inspect" d="M${par.x+122} ${par.y+141} v42"/>`)
        else lines.push(`<path d="M${X} ${Y} C${X+32} ${Y} ${z.x-32} ${z.y+70} ${z.x} ${z.y+70}" class="${path.has(n.id)?'on':''} ${n.pivotFrom?'switched':''}"/>`)
      }
      const kids=tree.children.get(n.id).length
      const state=n.state==='pending'&&!api.job?'review':n.state
      const tagText=nodeLabel(n,state,tree.children.get(n.id).some(c=>c.stage==='audit'))
      const summary=i?n.summary||n.reason||(state==='pending'?'正在处理，等待本轮结果…':'等待同步结果'):p.criteria||n.summary||p.cwd||'独立会话'
      cards.push(`<div class="item ${n.stage==='audit'?'audit':''} ${esc(state)} ${n.id===pick?'selected':''} ${path.has(n.id)?'lineage':''} ${matches.has(n.id)?'match':''}" style="transform:translate(${z.x}px,${z.y}px)">
        <button data-node="${esc(n.id)}" class="card" aria-pressed="${n.id===pick}">
        <div class="line"><span class="tag">${icon(i?(n.state==='done'?'check':n.pivotFrom?'fork':'clock'):'target',13)}${i?' #'+String(i).padStart(2,'0')+' · ':''}${esc(tagText)}</span>
        <small>${n.score==null?dt(n.at):esc(n.score)+' 分'}</small></div>
        <b>${esc(n.direction)}</b><span class="summary">${esc(summary)}</span></button>
        ${kids?`<button class="collapse ${z.paired?'paired':''}" data-fold="${esc(n.id)}" title="${hidden.has(n.id)?'展开':'折叠'}后续节点">${hidden.has(n.id)?'+':kids>1?kids:'−'}</button>`:''}</div>`)
    }
    layer.style.width=tree.w+'px';layer.style.height=tree.h+'px'
    layer.innerHTML=`<svg class="edges" width="${tree.w}" height="${tree.h}">${lines.join('')}</svg>`+cards.join('')
    transform()
  }
  function transform(){
    layer.style.transform=`translate(${x}px,${y}px) scale(${zoom})`
    const grid=Math.max(12,24*zoom)
    view.style.backgroundPosition=`${x}px ${y}px`;view.style.backgroundSize=`${grid}px ${grid}px`
    $('#scale').textContent=Math.round(zoom*100)+'%'
  }
  function fitScale(){
    return Math.min(1.12,Math.max(.001,(view.clientWidth-80)/tree.w),Math.max(.001,Math.max(60,view.clientHeight-160)/tree.h))
  }
  function fit(){
    if(!tree||!view.clientWidth)return
    zoom=fitScale()
    x=(view.clientWidth-tree.w*zoom)/2;y=(view.clientHeight-tree.h*zoom)/2;transform()
  }
  function scale(k,a=view.clientWidth/2,b=view.clientHeight/2){
    manualView=true
    const z=Math.min(2.8,Math.max(.001,zoom*k));x=a-(a-x)*z/zoom;y=b-(b-y)*z/zoom;zoom=z;transform()
  }
  function center(always){
    const n=tree?.pos.get(pick)
    if(!n)return
    const a=x+n.x*zoom,b=y+n.y*zoom
    if(!always&&a>15&&b>60&&a+245*zoom<view.clientWidth-15&&b+140*zoom<view.clientHeight-60)return
    x=view.clientWidth*(always ? .5 : .68)-(n.x+122)*zoom;y=view.clientHeight/2-(n.y+70)*zoom;transform()
  }
  function select(id,force=false){
    const p=project()
    if(!p||!byId(p,id))return
    pick=id;follow=id===p.focus;quick=''
    for(const n of pathTo(p,id).slice(0,-1))hidden.delete(n.id)
    render();center(force)
  }
  function searchState(){
    const p=project()
    hits=p?findNodes(p,$('#query').value):[]
    const i=newSearch?-1:hits.indexOf(pick)
    $('#hits').textContent=hits.length?(i<0?hits.length+' 项':(i+1)+' / '+hits.length):($('#query').value?'无匹配':'')
    for(const key of ['prev','next'])$('[data-act="'+key+'"]').disabled=!hits.length
  }
  function searchJump(dir){
    const i=newSearch?-1:hits.indexOf(pick)
    if(!hits.length)return
    newSearch=false
    const j=i<0?(dir>0?0:hits.length-1):(i+dir+hits.length)%hits.length
    zoom=Math.max(zoom,.95)
    select(hits[j],true)
  }
  function showSearch(){
    if(creating||!project()||api.loading)return
    $('#finder').hidden=false
    searchState()
    $('#query').focus();$('#query').select()
  }
  function hideSearch(){
    hits=[];$('#query').value='';$('#finder').hidden=true
    layer.querySelectorAll('.match').forEach(el=>el.classList.remove('match'))
  }
  async function create(run){
    const {main,space,w}=panel._context
    const key=$('#source').value
    const ws=key.startsWith('ws:')?w.find(q=>q.workspaceId===key.slice(3)):space
    const p=await api.add({derive:derive&&key==='source',goal:$('#goal').value,criteria:$('#criteria').value,source:key==='source'?main?.id:null,cwd:ws?.path||main?.cwd,
      workspace:ws?.workspaceId,...settingsValue()})
    draft='';criteria='';derive=false;tabSource='';switchProject(p)
    if(run)await api.start(p,{base:p.focus})
  }
  async function click(e){
    const t=e.target.closest('button')
    if(!t||t.disabled)return
    const {node,fold,act:key,step}=t.dataset,p=project()
    if(node)return select(node)
    if(fold){
      if(hidden.has(fold))hidden.delete(fold)
      else{hidden.add(fold);if(pathTo(p,pick).some(n=>n.id===fold))pick=fold}
      follow=false;quick='';render();return
    }
    if(step!=null){
      quick=quick===step?'':step
      $('#step').value=quick
      panel.querySelectorAll('.option').forEach(b=>b.classList.toggle('picked',b.dataset.step===quick))
      return
    }
    switch(key){
      case 'close':close();break
      case 'new':creating=true;render();$('#goal')?.focus();break
      case 'cancel-new':creating=false;render();break
      case 'create':case 'launch':return create(key==='launch')
      case 'inc':case 'dec':$('#rounds').value=fitNumber(+$('#rounds').value+(key==='inc'?1:-1),4,1,100);changedSettings();break
      case 'open':return openSession(byId(p,pick).sid)
      case 'live':return openSession(byId(p,p.run.active)?.sid)
      case 'fit':manualView=false;fit();break
      case 'locate':hidden.clear();zoom=Math.max(.9,zoom);select(p.focus,true);break
      case 'in':scale(1.17);break
      case 'out':scale(1/1.17);break
      case 'reload':return api.load()
      case 'export':return download(p)
      case 'markdown':return download(p,pick)
      case 'search':return showSearch()
      case 'hide-search':hideSearch();view.focus();break
      case 'next':return searchJump(1)
      case 'prev':return searchJump(-1)
      case 'pause':return api.pause()
      case 'stop':return api.pause(true)
      case 'sync':return api.reconcile(p)
      case 'save':await api.setPrefs(p,settingsValue());notify('下批设置已保存。');break
      case 'audit':{
        if(api.job)return
        Object.assign(p,settingsValue())
        follow=true;quick=''
        return api.start(p,{base:pick,auditOnly:true})
      }
      case 'resume':follow=true;quick='';return api.start(p,{resume:true})
      case 'retry-pivot':case 'start':{
        const opts=key==='retry-pivot'?{...p.run.plan}:{base:pick,step:quick}
        Object.assign(p,settingsValue())
        follow=true;quick=''
        return api.start(p,opts)
      }
    }
  }
  function changedSettings(){
    $('#val').textContent=$('#threshold').value
    $('.threshold').hidden=!$('#auto').checked
    $('.optAudit').hidden=!$('#refine').checked
    $('#refineHint').textContent=refineHint(settingsValue().limit,$('#boost').checked)
    if($('#budget'))$('#budget').textContent=settingsValue().limit
    if(creating)prefsDraft=settingsValue()
  }
  dom.addEventListener('click',e=>act(()=>click(e)))
  dom.addEventListener('input',e=>{
    if(e.target.id==='derive'){derive=e.target.checked;refreshSource()}
    if(e.target.id==='goal')draft=e.target.value
    if(e.target.id==='criteria')criteria=e.target.value
    if(e.target.id==='query'){newSearch=true;searchState();if(project())draw(project())}
    if(e.target.id==='step')quick=e.target.value
    if(['threshold','auto','rounds','refine','boost'].includes(e.target.id))changedSettings()
  })
  dom.addEventListener('change',e=>{
    if(e.target.id==='projects')switchProject(api.db.projects.find(p=>p.id===e.target.value))
    if(e.target.id==='source'){tabSource=e.target.value;refreshSource()}
    if(e.target.id==='rounds')e.target.value=settingsValue().limit
  })
  view.addEventListener('wheel',e=>{
    e.preventDefault();const rect=view.getBoundingClientRect()
    scale(Math.exp(-Math.max(-200,Math.min(200,e.deltaY))*.0017),e.clientX-rect.left,e.clientY-rect.top)
  },{passive:false})
  view.addEventListener('pointerdown',e=>{
    if(e.button!==0||e.target.closest('button'))return
    view.setPointerCapture(e.pointerId);drag=[e.clientX-x,e.clientY-y];view.classList.add('drag')
  })
  view.addEventListener('pointermove',e=>{if(drag){manualView=true;x=e.clientX-drag[0];y=e.clientY-drag[1];transform()}})
  view.addEventListener('lostpointercapture',()=>{drag=null;view.classList.remove('drag')})
  const onKey=e=>{
    if(!page.hidden&&(e.ctrlKey||e.metaKey)&&e.code==='KeyF'&&!creating){e.stopImmediatePropagation();e.preventDefault();showSearch()}
    else if(!page.hidden&&dom.activeElement===$('#query')&&e.key==='Enter'&&!e.isComposing){e.preventDefault();e.stopImmediatePropagation();searchJump(e.shiftKey?-1:1)}
    else if(e.key==='Escape'&&!page.hidden){e.stopImmediatePropagation();e.preventDefault();if(!$('#finder').hidden){hideSearch();view.focus()}else close()}
    else if(e.altKey&&e.shiftKey&&e.code==='KeyD'){e.stopImmediatePropagation();e.preventDefault();if(page.hidden)show();else close()}
  }
  window.addEventListener('keydown',onKey,true)
  entry.addEventListener('click',show)
  const watch=new MutationObserver(locateEntry)
  watch.observe(document.body,{childList:true,attributes:true,attributeFilter:['data-ds-dark-theme']})
  const resize=new ResizeObserver(()=>{if(!page.hidden&&!view.hidden)center(false)})
  resize.observe(view)
  locateEntry()
  ctx.effect(()=>()=>{
    unmounted=true;api.dispose();clearTimeout(toastTimer);watch.disconnect();resize.disconnect()
    window.removeEventListener('keydown',onKey,true);entry.remove();el.remove()
  },'wayfinder: direction tree')
}
