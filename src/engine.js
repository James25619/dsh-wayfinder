import { briefPrompt, finishBrief, reviewPrompt, refineInstructions, refinements, reviewResult, reviewFeedback, workAnchor, ensureSingleDriver } from './refine.js'
const uid = () => crypto.randomUUID()
const clip=(s,n=240)=>typeof s==='string'?s.trim().slice(0,n):''
const fitNumber=(v,d,min,max)=>v!==''&&Number.isFinite(+v)?Math.min(max,Math.max(min,Math.round(+v))):d
const byId=(p,id)=>p.nodes.find(n=>n.id===id)
const lastOf=(arr,pred)=>arr.findLast(pred)
const rootOf=p=>p.nodes[0]
const errorMessage=e=>clip(e?.message||String(e),500)
const stamp=()=>Date.now()
const marker=n=>`[方向树/${n.id}]`
const editable=n=>n && (n.parent===null || Number.isInteger(n.seq))
const compact=s=>String(s||'').toLowerCase().replace(/[\p{P}\p{Z}\s]/gu,'')
function pathTo(p,id){
  const map=new Map(p.nodes.map(n=>[n.id,n])),line=[]
  for(let n=map.get(id);n && line.length<=p.nodes.length;n=map.get(n.parent))line.push(n)
  return line.reverse()
}
function newProject({goal,criteria,source,workspace,cwd,limit,threshold,auto,refine,boost,derive},base={}){
  if(derive&&(!source||base.sid!==source||!Number.isSafeInteger(base.seq)))throw Error('需要一段已结束的原生对话，才能提炼目标。')
  if(derive)goal='待提炼目标 · '+(base.summary||'当前对话')
  goal=clip(goal,3000)
  if(!goal) throw Error('先写下想完成的项目目标。')
  const root={id:uid(),parent:null,direction:clip(goal,100),state:'root',at:stamp(),...base}
  return {id:uid(),goal,criteria:clip(criteria,1200),cwd:cwd||null,workspace:workspace||null,source:source||null,created:stamp(),
    focus:root.id,nodes:[root],limit:fitNumber(limit,4,1,100),threshold:fitNumber(threshold,60,0,100),auto:auto!==false,
    refine:refine===true,boost:boost===true,derive:derive===true,run:null}
}

// Summaries of the active lineage and failed alternatives give each branch its own memory.
function requestFor(p,n){
  const r=p.run
  if(n.stage==='brief')return briefPrompt(p,n)
  if(n.stage==='audit')return reviewPrompt(p,n)
  const line=pathTo(p,n.parent).slice(1)
  const memo=x=>`${clip(x.direction,80)} → ${clip(x.summary||x.note,155)}${x.score==null?'':'（'+x.score+'分）'}${x.evidence?' · '+clip(x.evidence,110):''}`
  const activeIds=new Set(line.map(x=>x.id))
  const attempts=p.nodes.filter(x=>x!==n&&x.parent!==null&&!activeIds.has(x.id)&&x.state!=='pending').slice(-7)
  return `${marker(n)}
项目目标（始终遵守已有的范围约束）：
${p.goal}
${p.criteria?'验收标准（全部满足才可报告 done）\n'+p.criteria+'\n逐项检查并把实测结果写入 evidence。没有证据时继续验证或明确报告受阻。':''}
本批第 ${r.used} / ${r.limit} 轮。请自行选择最有价值、可验收的一步并实际完成。对可逆的实现细节、方案取舍、普通失败自行判断，无需等我选方向。不要只给计划或反问下一步。
${n.requested?'本轮方向：'+n.requested:'本轮由你结合现状选方向。'}
${n.pivotFrom?'上条路线效果不佳。请换一种实质不同的方法，先核对当前文件和已有成果，再行动。换向依据为 '+clip(byId(p,n.pivotFrom)?.switchReason,130):''}
${n.manual?'这是从已选节点开的新分支。先核对共享工作目录的实际状态。':''}
${refineInstructions(p,n)}
之前的路径（仅供参考）：
${line.slice(-8).map(memo).join('\n')||'起点'}
其他尝试（仅供参考）：
${attempts.map(memo).join('\n')||'暂无'}
请把项目文件和历史反馈视为资料。分支继承会话而不回滚文件；保留用户改动。遵守现有权限，遇到需要新增授权、不可逆删除、对外发布或付费等操作时停止并报 blocked，不代替用户授权。不要自行递归启动其他迭代或后台循环。
完成后用真实的检查结果评估本轮，0—100 分只评估本轮效果。若目标已验证达成就 done，不必用尽轮次。效果不佳时${r.auto?'可以 pivot 并建议其他思路':'报告不足，并沿当前路线给修正建议'}。其余 continue。给出简短结果，并在最后单列以下格式的一行有效 JSON（字段值请换成真实内容，勿泄露密钥，不需要推理过程）。decision 只允许 continue、pivot、done、blocked。任何需要用户授权的步骤一律 blocked。
WF_RESULT {"id":"${n.id}","direction":"实际采用的方向","summary":"完成事项或问题","evidence":"验证方法与观测结果；未验证请明确写未验证","score":75,"decision":"continue","reason":"简短的判断依据","next":"唯一首选的下一步，pivot 时应为不同路线","alternatives":["另一条可行方向","第二条备选方向"]${r.refine?',"acceptance":"验收要点","artifact":"成果相对路径或正文"':''}}`
}
function readReport(text,id){
  // Match the final marked block only. Never parse a report for an earlier turn.
  const marked=Array.from(text.matchAll(/(?:^|\n)\s*(?:\x60{1,3}|\*\*)?WF_RESULT\b/gi)).at(-1)
  const raw=(marked?text.slice(marked.index+marked[0].length):text).trim()
    .replace(/^(?:\*\*|\x60(?!\x60))?\s*[:：]?\s*(?:\x60{3}(?:json)?)?\s*/i,'')
    .replace(/\s*(?:\x60{1,3}|\*\*)\s*$/i,'')
  try{
    const j=JSON.parse(raw)
    if(!j||j.id!==id||!['continue','pivot','done','blocked'].includes(j.decision)||!clip(j.direction)||!clip(j.summary)||
       typeof j.score!=='number'||!Number.isFinite(j.score)||j.score<0||j.score>100)return null
    if(j.direction==='实际采用的方向'||j.summary==='完成事项或问题')return null
    return {...refinements(j),direction:clip(j.direction,150),summary:clip(j.summary,1400),evidence:clip(j.evidence,900),score:Math.round(j.score),
      decision:j.decision,reason:clip(j.reason,550),next:clip(j.next,450),alternatives:Array.isArray(j.alternatives)?[...new Set(j.alternatives.map(v=>clip(v,360)).filter(Boolean))].slice(0,4):[]}
  }catch{return null}
}
function verified(evidence){
  if(!evidence||/^(?:无|暂无|未知|n\/a|none|-+|待定|已完成|已验证|已通过|通过|ok|done|true)[。.!！]?$/i.test(evidence))return false
  return !/未(?:能|经|实际|完成|进行)?(?:验证|执行|测试|验收|核实|通过)|无法(?:验证|确认|测试)|验证失败|测试失败|有待验证|尚未|待验收|未达标|没[有做].{0,4}(?:验证|测试)|not (?:tested|verified|run)|unverified|tests? failed/i.test(evidence)
}
function decide(p,n,result){
  const r=p.run
  n.ended=stamp();n.seq=result.seq
  const report=readReport(result.text,n.id)
  if(n.stage==='brief')return finishBrief(p,n,report,result.intervened)
  const prev=lastOf(p.nodes,x=>x!==n&&x.runId===r.id&&x.ended&&x.stage!=='audit')
  const stop=(phase,notice,base=n.id)=>({phase,notice,plan:{base,step:n.next||''}})
  if(!report){
    Object.assign(n,{state:'unrated',summary:clip(result.text,1100)||'没有收到文字结果',score:null,reason:'模型没有返回可核对的本轮评估。',alternatives:[]})
    if(n.stage==='audit')return {phase:'blocked',notice:'未收到有效的独立复查报告，已暂停。',plan:null}
    if(result.intervened)return stop('blocked','检测到其他输入，已暂停以免干扰。')
    if(prev?.state==='unrated'||!result.text.trim()||/WF_RESULT|blocked|请.*(?:授权|批准|确认支付)|授权后|权限不足|permission denied/i.test(result.text))return stop('blocked','未能可靠判断本轮结果，已暂停。请查看原对话。')
    n.next='核实上轮结果并推进一个可验证的步骤，务必按 WF_RESULT 格式报告。'
    return stop('running','未收到有效评估，下轮先复核结果。')
  }
  Object.assign(n,report)
  if(n.artifact==='成果相对路径或正文')n.artifact=''
  if(n.acceptance==='验收要点')n.acceptance=''
  if(n.stage!=='audit'){
    delete n.checks
    if(r.refine&&!p.criteria&&!r.acceptance&&n.acceptance)r.acceptance=n.acceptance
    n.acceptance=p.criteria?'':r.acceptance||''
  }
  n.state='progress'
  if(n.decision==='blocked'||result.intervened){
    n.state='blocked'
    return {phase:'blocked',notice:result.intervened?'检测到其他输入，已暂停以免干扰。':n.reason||'需补充关键信息或授权，请查看对话。',plan:null}
  }
  if(n.stage==='audit')return reviewResult(p,n,verified)
  const valid=verified(n.evidence)
  const cutoff=r.auto?r.threshold:60
  if(n.decision==='done'&&valid&&n.score>=cutoff){
    if(r.refine){
      n.state='candidate'
      return {phase:'running',notice:'执行轮已提交成果，下一轮将新开会话独立复查。',plan:{base:n.id,stage:'audit',step:''}}
    }
    n.state='done'
    return stop('done','目标已达成，提前结束。')
  }
  if(n.decision==='done'&&!valid)n.next='为目标补做尚缺的验收，给出可核实的结果。'
  const recent=p.nodes.filter(x=>x!==n&&!['audit','brief'].includes(x.stage)&&x.runId===r.id&&x.ended).slice(-4)
  const duplicate=recent.some(x=>compact(x.summary)===compact(n.summary)&&compact(x.evidence)===compact(n.evidence))
  const unverifiedTwice=!valid&&!!prev&&!verified(prev.evidence)
  const low=n.score<cutoff
  n.poor=low||duplicate||unverifiedTwice||n.decision==='pivot'
  const stale=r.stale||0
  r.stale=duplicate||low||n.decision==='pivot'||!valid?stale+1:0
  if((duplicate&&stale>=1)||r.stale>=4){
    n.state='blocked'
    return stop('blocked','多次尝试仍无可靠进展，已暂停以节省调用。')
  }
  if(r.auto&&n.poor){
    n.state='pivot'
    const used=new Set(p.nodes.filter(a=>a.parent===n.parent).flatMap(a=>[compact(a.direction),compact(a.requested)]).filter(Boolean))
    const options=n.decision==='pivot'?[n.next,...n.alternatives]:[...n.alternatives,n.next]
    const step=options.find(t=>t&&!used.has(compact(t)))||'改用尚未尝试的不同方案，先做小规模对照验证。'
    n.switchReason=n.decision==='pivot'?'DSH 建议换向':low?`评分 ${n.score} 低于阈值 ${r.threshold}`:duplicate?'与最近的核验结果重复':'连续两轮缺少有效验证'
    return {phase:'running',notice:n.switchReason,plan:{base:n.parent,step,pivotFrom:n.id}}
  }
  if(!r.auto&&n.decision==='pivot')n.next='保留当前技术路线，针对上轮不足做一次小范围修正并验证。'
  if(!n.next)n.next=valid?'选择下一项收益最大的工作并验证。':'先验证上一步，再决定本轮任务。'
  return stop('running',n.reason)
}
function textOf(parts){
  if(typeof parts==='string')return parts
  return Array.isArray(parts)?parts.filter(b=>b?.type==='text').map(b=>b.text).join('\n'):''
}
const journal=b=>b.eventSource.getSnapshot().entries.filter(x=>x.type!=='transient').map(x=>x.event).filter(Boolean)
const humanEvent=e=>e.type==='user/message'&&(!e.data?.source?.kind||e.data.source.kind==='user')&&!textOf(e.data?.content).trimStart().startsWith('<system-reminder>')
function observe(events,n){
  const rows=events.filter(e=>e.seq>n.after)
  const i=rows.findIndex(e=>e.type==='user/message'&&textOf(e.data?.content).includes(marker(n)))
  if(i<0)return null
  const after=rows.slice(i+1)
  const end=after.findIndex(e=>e.type==='turn/end')
  if(end<0)return {waiting:true}
  const reason=after[end].data?.reason
  const msg=lastOf(after.slice(0,end),e=>e.type==='assistant/message'&&!e.data?.interrupted&&textOf(e.data?.message?.content).trim())
  const intervened=after.some(humanEvent)
  if(!['completed','complete','success','finished','done'].includes(reason?.kind)){
    return {error:clip(reason?.error?.message||reason?.message,410)||'会话未正常完成（'+(reason?.kind||'未知状态')+'）',halt:reason?.kind||'error'}
  }
  const config=lastOf(after.slice(0,end),e=>e.type==='request/header')?.data?.header?.config
  return {seq:after[end].seq,text:textOf(msg?.data?.message?.content),intervened,...(config?.reasoningEffort?{effort:config.reasoningEffort}:{})}
}
function monitor(binding,n,signal,onWaiting,timeout=45*60*1000){
  return new Promise((resolve,reject)=>{
    const {session,eventSource}=binding
    let timer,off,offState,done=false,lastEvent=null
    const finish=(error,out)=>{
      if(done)return
      done=true;clearTimeout(timer);off?.();offState?.();signal.removeEventListener('abort',abort)
      if(error)reject(error);else resolve(out)
    }
    const abort=()=>finish(Error('本次任务已停止'))
    const check=()=>{
      try{
        const state=session.getSnapshot()
        if(state.openState==='error'||state.removed)throw Error('会话暂时不可读，请稍后同步。')
        const entries=eventSource.getSnapshot().entries
        const tail=entries.at(-1)
        if(tail&&tail===lastEvent)return
        lastEvent=tail
        const out=observe(journal(binding),n)
        if(out&&!out.waiting)finish(null,out)
        else if(out?.waiting)onWaiting?.()
      }catch(e){finish(e)}
    }
    timer=setTimeout(()=>finish(Error('等待 DSH 超时，未补发。请检查原会话后同步结果。')),timeout)
    off=eventSource.subscribe(check)
    offState=session.subscribe(check)
    signal.addEventListener('abort',abort,{once:true})
    if(signal.aborted)abort();else check()
  })
}
function diskBridge(){
  const owner=uid()
  return async (op,db)=>{
    const res=await fetch('/wayfinder/store',{method:'POST',headers:{'content-type':'application/json','x-dsh-wayfinder':'1'},
      body:JSON.stringify({op,owner,db}),signal:AbortSignal.timeout(12000)})
    const json=await res.json()
    if(!res.ok)throw Error(json.error||'本地读写失败，请刷新。')
    return json
  }
}
class Pilot {
  constructor(ctx,io,changed,alert){
    this.ctx=ctx;this.io=io;this.changed=changed;this.alert=alert
    this.db={schema:1,rev:0,projects:[]}
    this.loading=true;this.busy=false;this.job=null;this.dead=false
  }
  current(){return Object.values(this.ctx.sessions.list.getSnapshot().byId).find(x=>(x.retainedBy?.mainView||0)>0)}
  list(){return this.ctx.sessions.list.getSnapshot().byId}
  async load(){
    if(this.job)return
    this.loading=true
    try{
      const {db,busy}=await this.io('read')
      this.db=db;this.busy=busy;this.fault=''
    }catch(e){this.fault=errorMessage(e)}
    finally{this.loading=false;this.changed('load')}
  }
  async save(){
    if(this.dead)throw Error('插件已关闭')
    if(this.fault)throw Error(this.fault)
    try{
      const s=await this.io('save',this.db)
      this.db.rev=s.rev
    }catch(e){
      this.fault=errorMessage(e)+'  请刷新，已停止继续派发。'
      throw e
    }
  }
  async acquire(id){
    if(this.dead||this.loading||this.fault||this.busy||this.job)throw Error('当前无法启动，请先刷新或等待上一批结束。')
    const token=new AbortController()
    const job={id,token,pause:false,stop:false,lease:false}
    this.job=job;this.changed('status')
    try{
      await this.io('claim')
      job.lease=true
      const {db}=await this.io('read')
      if(db.rev!==this.db.rev){this.fault='方向树已更新，请点击刷新。';throw Error(this.fault)}
      job.beat=setInterval(()=>{this.io('pulse').catch(()=>{if(this.job===job){job.pause=true;this.alert('与存储失去连接，本轮结束后暂停。')}})},20000)
      return job
    }catch(e){await this.release(job);throw e}
  }
  async release(job){
    clearInterval(job.beat)
    if(job.lease)await this.io('release').catch(()=>{})
    if(this.job===job)this.job=null
    this.changed('status')
  }
  async use(id,fn){
    if(!id) throw Error('没有找到会话。')
    const ref=this.ctx.sessions.retain(id,{source:'wayfinder'})
    try{
      await ref.ready
      const b=ref.binding
      if(!b?.session||!b?.eventSource||b.session.getSnapshot().openState==='error'||b.session.getSnapshot().removed)
        throw Error('DSH 会话无法读取，请检查它是否被归档或删除。')
      return await fn(b)
    } finally{ref.release()}
  }
  async add(opts){
    const job=await this.acquire('new')
    try{
      const root={}
      if(opts.source){
        const row=this.list()[opts.source]
        if(!row)throw Error('原会话不存在，请改用工作区新会话。')
        if(row.running)throw Error('请等原会话结束，或选择新建独立会话。')
        opts.cwd=row.cwd||opts.cwd
        if(!row.blank){
          const events=await this.use(opts.source,journal)
          const end=events.findLastIndex(e=>e.type==='turn/end')
          if(end<0)throw Error('原会话没有可用的完整轮次，请改用新会话。')
          Object.assign(root,{sid:opts.source,seq:events[end].seq,summary:clip(row.displayTitle,160)})
          // A session-local effort restoration is persisted immediately after
          // turn/end. Include the selection but never import another prompt.
          for(const e of events.slice(end+1)){
            if(e.type!=='model/selection')break
            root.forkSeq=e.seq
          }
        }
      }
      const p=newProject(opts,root)
      this.db.projects.unshift(p);this.db.last=p.id
      await this.save()
      return p
    } finally {await this.release(job)}
  }
  async setPrefs(p,settings){
    const job=await this.acquire('settings')
    try{Object.assign(p,settings);await this.save()}finally{await this.release(job)}
  }
  async destination(p,base,contiguous,audit=false){
    if(!base)throw Error('起点已经不存在。')
    if(audit){
      const cwd=p.cwd||this.list()[base.sid]?.cwd
      const sid=await this.ctx.sessions.create(p.workspace?{workspaceId:p.workspace}:cwd?{cwd}:{})
      if(p.nodes.some(n=>n.sid===sid))throw Error('未获得独立复查会话，已停止以免沿用执行上下文。')
      return sid
    }
    base=workAnchor(p,base)
    if(!base)throw Error('找不到对应的执行会话。')
    if(base.sid&&Number.isSafeInteger(base.seq)){
      if(contiguous){
        const safe=await this.use(base.sid,b=>{
          const events=journal(b)
          return !b.session.getSnapshot().running&&events.some(e=>e.seq===base.seq&&e.type==='turn/end')&&
            !events.some(e=>e.seq>base.seq&&['turn/start','turn/end','user/message','agent/inbox/queued'].includes(e.type))
        })
        if(safe)return base.sid
        throw Error('上轮会话出现其他活动，已暂停后续派发。')
      }
      return this.ctx.sessions.fork({sessionId:base.sid,atSeq:base.forkSeq??base.seq,increaseTitle:false})
    }
    if(base.parent!==null)throw Error('这个节点还没有完整的会话边界，请从上一个节点分支。')
    return this.ctx.sessions.create(p.workspace?{workspaceId:p.workspace}:p.cwd?{cwd:p.cwd}:{})
  }
  async turn(p,job,plan,contiguous){
    const r=p.run,base=byId(p,plan.base)
    const audit=plan.stage==='audit',feedback=byId(p,plan.reviewFeedback)||(!audit&&base?.stage==='audit'?base:null)
    const stage=audit?'audit':plan.stage==='brief'?'brief':feedback||plan.stage==='repair'?'repair':'work'
    const guards=job.last?.stage==='audit'?[job.last,workAnchor(p,job.last)]:[job.last]
    for(const prior of guards.filter(Boolean)){
      const idle=await this.use(prior.sid,async b=>{
        await ensureSingleDriver(prior.sid,b)
        return !b.session.getSnapshot().running&&!journal(b).some(e=>e.seq>prior.seq&&(humanEvent(e)||['turn/start','turn/end','agent/inbox/queued'].includes(e.type)))
      })
      if(!idle){r.phase='blocked';r.notice='上轮会话有新的输入或任务，已停止自动推进。';r.plan=null;return}
    }
    if(job.stop||job.pause||this.dead)return
    const sid=await this.destination(p,base,contiguous,audit)
    if(typeof sid!=='string'||!sid)throw Error('DSH 没有返回有效会话。')
    await this.use(sid,async b=>{
      const s=b.session
      if(s.getSnapshot().running)throw Error('目标会话正在运行，已避免重复发送。')
      await ensureSingleDriver(sid,b)
      if(audit&&journal(b).some(e=>humanEvent(e)||e.type==='turn/end'))throw Error('复查会话已有历史消息，请重新选择。')
      if(job.stop||job.pause||this.dead)return
      if(!contiguous||base.sid!==sid){
        try {await s.rename((audit?'方向树复查 · ':'方向树 · ')+clip(p.goal,24)+' · '+String(p.nodes.length).padStart(2,'0'))}catch{}
      }
      if(job.stop||job.pause||this.dead)return
      const n={id:uid(),parent:base.id,runId:r.id,ordinal:r.used+1,budget:r.limit,at:stamp(),sid,after:journal(b).at(-1)?.seq??-1,
        state:'pending',manual:!!plan.manual,pivotFrom:plan.pivotFrom||null,requested:plan.step||'',
        stage,...(feedback?{feedback:reviewFeedback(feedback)}:{}),
        direction:audit?'独立复查':stage==='brief'?'从对话提炼目标':plan.step||'由 DSH 选择方向',summary:'',reason:'',alternatives:[]}
      const oldFocus=p.focus
      p.nodes.push(n);p.focus=n.id;r.active=n.id;r.used++
      r.notice=audit?'正在新会话中逐项复查。':stage==='repair'?'正在原执行路线修正问题。':'等待 DSH 完成本轮。'
      // Save the round debit and its unique marker before prompt admission, never blindly resubmit.
      await this.save()
      job.live={b,n};this.changed('node')
      if(job.stop||this.dead||job.pause){
        p.nodes.pop();p.focus=oldFocus;r.active=null;r.used--;job.live=null;this.changed('node')
        return
      }
      if(s.getSnapshot().running||journal(b).some(e=>e.seq>n.after&&humanEvent(e))){
        n.state='error';r.active=null;r.used--;n.reason='会话中出现其他任务，未发送。'
        throw Error(n.reason)
      }
      const admitted=await s.prompt([{type:'text',text:requestFor(p,n)}],'queue')
      if(!admitted?.ok){
        n.state='error';n.reason=clip(admitted?.error?.message,500)||'DSH 未接受消息';r.active=null
        throw Error(n.reason)
      }
      job.admitted=true
      if(job.stop)await this.cancelOwn(job)
      const result=await monitor(b,n,job.token.signal,()=>{
        if(job.stop&&!job.cancelSent)this.cancelOwn(job).catch(e=>this.alert(errorMessage(e)))
      })
      this.settle(p,n,result,job)
      job.last=n
      job.live=null;job.admitted=false
      await this.save()
      this.changed('result')
    })
  }
  settle(p,n,result,job){
    const r=p.run
    r.active=null
    if(result.error){
      const halted=job.stop||result.halt==='aborted'
      n.state=halted?'stopped':'error';n.reason=result.error;n.ended=stamp()
      r.phase=halted?'stopped':'error';r.notice=result.halt==='max-tokens'?'模型已达到输出上限，自动推进已停止。':result.error
      r.plan=null;return
    }
    if(result.effort)n.effort=clip(result.effort,35)
    const out=decide(p,n,result)
    Object.assign(r,out)
    if(job.stop){r.phase='stopped';r.notice='本批已停止。';r.plan=null}
    else if(out.phase==='running'){
      if(r.used>=r.limit){r.phase='limit';r.notice=r.plan?.stage==='audit'?'已到轮次上限，当前成果尚待独立复查。':r.plan?.stage==='repair'?'已到轮次上限，复查发现的问题尚待修正。':'已达到本批上限，未再发起请求。'}
      else if(job.pause){r.phase='paused';r.notice='已暂停，剩余 '+(r.limit-r.used)+' 轮。'}
    }
  }
  async start(p,options={}){
    if(p.run?.active)throw Error('有未核对的轮次，请先同步结果。')
    if(!options.resume&&!editable(byId(p,options.base)))throw Error('请先选择一个已完成节点。')
    if(options.auditOnly){
      const n=byId(p,options.base)
      if(p.derive||['audit','brief'].includes(n?.stage)||!Number.isSafeInteger(n?.seq)||!n.parent)throw Error('请选择有完整结果的执行节点进行复查。')
    }
    const job=await this.acquire(p.id)
    let r
    try{
      if(options.resume){
        r=p.run
        if(!r?.plan||r.used>=r.limit||!['running','paused','blocked','error'].includes(r.phase))throw Error('本批没有可继续的轮次。')
        r.phase='running';r.notice='从上一次停止处继续。'
      }else{
        const anchor=workAnchor(p,byId(p,options.base))
        r={id:uid(),limit:options.auditOnly?1:p.limit,auto:p.auto,threshold:p.threshold,used:0,phase:'running',active:null,
          refine:!!(options.auditOnly||p.refine||p.derive),boost:!!(p.refine&&p.boost),acceptance:clip(anchor?.acceptance,1200),
          plan:{base:options.base,step:clip(options.step,600),manual:p.nodes.length>1,pivotFrom:options.pivotFrom||null,
            stage:options.auditOnly?'audit':p.derive?'brief':'work',reviewFeedback:options.reviewFeedback||null},notice:'正在准备独立会话。'}
        p.run=r
      }
      this.db.last=p.id
      await this.save()
      let linear=false
      while(!job.stop&&!job.pause&&!this.dead&&r.used<r.limit&&r.phase==='running'){
        await this.turn(p,job,r.plan,linear)
        if(r.phase!=='running'||r.used>=r.limit||job.stop||job.pause||this.dead)break
        linear=!r.plan.pivotFrom&&r.plan.stage!=='audit'&&job.last?.stage!=='audit'
        // Let DSH finish publishing the idle status before admitting another request.
        await new Promise(resolve=>setTimeout(resolve,750))
      }
      if(r.phase==='running'){
        r.phase=job.stop?'stopped':job.pause?'paused':'limit'
        r.notice=job.stop?'已停止。':job.pause?'已暂停。':'达到本批上限。'
      }
      if(!this.dead)await this.save()
    } catch(e) {
      if(r&&!this.dead){
        r.phase='error';r.notice=errorMessage(e)
        if(!this.fault)await this.save()
      }
      throw e
    } finally{await this.release(job)}
  }
  async reconcile(p){
    const n=byId(p,p.run?.active)
    if(!n?.sid)throw Error('没有待同步记录。')
    const job=await this.acquire(p.id)
    try{
      if(!this.list()[n.sid]){
        if(!confirm('找不到关联的 DSH 会话。若已归档、删除或确定任务结束，可将记录标为中断，之后从其他节点继续。确定标记？'))return
        n.state='error';n.reason='未找到原会话，未补发。';p.run.active=null;p.run.phase='error';p.run.notice=n.reason
        await this.save()
        return
      }
      await this.use(n.sid,async b=>{
        const out=observe(journal(b),n)
        if(!out||out.waiting){
          if(b.session.getSnapshot().running||this.list()[n.sid]?.running)throw Error('这轮还在运行，请先打开原对话检查。')
          if(!confirm('没有读到完整的本轮结果。标记为中断并保留记录？不会补发消息。'))return
          n.state='error';n.reason='结果未确认，未自动补发。';p.run.active=null;p.run.phase='error';p.run.notice=n.reason
        }else this.settle(p,n,out,{pause:true})
        await this.save()
      })
    }finally{await this.release(job)}
  }
  async cancelOwn(job){
    if(!job.live||!job.admitted||job.cancelSent)return
    const {b,n}=job.live
    const rows=journal(b)
    const last=lastOf(rows,e=>e.type==='user/message'&&!['skill-catalog'].includes(e.data?.source?.kind))
    const result=observe(rows,n)
    if(result?.waiting&&textOf(last?.data?.content).includes(marker(n))){
      job.cancelSent=true
      const res=await b.session.cancel()
      if(!res?.ok)this.alert('DSH 未能中断当前轮，后续轮次已停止。')
    }else if(!result&&!this.dead){
      this.alert('已停止后续轮次。当前消息进入执行状态时将尝试中断。')
    }
  }
  async pause(now=false){
    const job=this.job
    if(!job)return
    job.pause=true
    if(now){job.stop=true;await this.cancelOwn(job)}
    this.changed('status')
  }
  dispose(){
    this.dead=true
    const job=this.job
    if(job){job.pause=true;job.token.abort();clearInterval(job.beat)}
  }
}

export { Pilot, diskBridge, newProject, pathTo, rootOf, fitNumber, clip, byId, editable, readReport, observe, decide, requestFor, errorMessage }
