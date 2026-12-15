import test from 'node:test'
import assert from 'node:assert/strict'
import {newProject,decide,requestFor,observe,Pilot} from '../src/engine.js'
import {reviewCriteria,workAnchor,ensureSingleDriver} from '../src/refine.js'
import {traceMarkdown,diagram,findNodes} from '../src/trace.js'
import {reviewEffort} from '../index.js'

const checks=[
  {id:1,passed:true,observed:'冷启动三次的中位数 1.6s'},
  {id:2,passed:true,observed:'390px 下连续点击开关三次，状态正确'}
]
function setup(params={}){
  const p=newProject({goal:'优化站点',criteria:'首屏低于 2 秒\n菜单可开合',cwd:'test-root',refine:true,...params})
  p.run={id:'batch',used:0,limit:p.limit,threshold:60,auto:p.auto,refine:p.refine,phase:'running'}
  return p
}
function step(p,fields={},job={}){
  const r=p.run,index=++r.used
  const n={id:'node'+index,sid:'sid'+index,parent:r.plan?.base||p.focus,stage:r.plan?.stage||'work',runId:r.id}
  const audit=n.stage==='audit'
  const result={id:n.id,direction:audit?'独立验收':'重排资源',summary:audit?'达标':'作者自评不错',score:91,decision:'done',
    evidence:audit?'冷启动测速 1.6 秒，两组交互复测通过':'工作轮自测 1.4 秒',reason:audit?'重新取样':'作者推荐通过',
    ...(audit?{checks}:{artifact:'index.html'}),...fields}
  p.nodes.push(n);p.focus=n.id
  new Pilot({}).settle(p,n,{seq:10*index,text:'WF_RESULT '+JSON.stringify(result)},job)
  return n
}
test('refinement is opt-in and older projects still finish on their original rules',()=>{
  assert.equal(newProject({goal:'优化'}).refine,false)
  const p=setup()
  delete p.run.refine
  assert.equal(step(p).state,'done')
  assert.equal(p.run.phase,'done')
})
test('a passing worker schedules one clean audit with only the target and deliverable',()=>{
  const p=setup(),worker=step(p)
  assert.equal(worker.state,'candidate')
  assert.equal(p.run.plan.stage,'audit')
  const check=step(p)
  const msg=requestFor(p,check)
  assert.match(msg,/index\.html/)
  assert.match(msg,/1\. 首屏低于/)
  assert.doesNotMatch(msg,/作者推荐通过|作者自评不错|工作轮自测|sid1|91分/)
  assert.equal(p.run.phase,'done')
  assert.equal(p.run.plan,null)
  assert.equal(check.checks[1].item,'菜单可开合')
  assert.match(traceMarkdown(p,check.id),/状态正确/)
  assert.deepEqual(findNodes(p,'390px'),[check.id])
})
test('manual stop, pause and the hard limit win over any proposed audit',()=>{
  const p=setup({limit:1})
  step(p)
  assert.equal(p.run.phase,'limit')
  assert.match(p.run.notice,/尚待/)
  assert.equal(p.run.used,1)
  const a=setup()
  step(a,{},{pause:true})
  assert.equal(a.run.phase,'paused')
  assert.equal(a.run.plan.stage,'audit')
  const b=setup()
  step(b,{},{stop:true})
  assert.equal(b.run.phase,'stopped')
  assert.equal(b.run.plan,null)
})
test('a missing or duplicated checklist item cannot pass, even with a perfect score',()=>{
  for(const rows of [[],[checks[0]],[checks[0],checks[0]],[checks[1],{id:1,passed:true,observed:'通过'}],[checks[1],{id:1,passed:true,observed:'未验证'}]]){
    const p=setup()
    step(p);step(p,{score:100,checks:rows})
    assert.notEqual(p.run.phase,'done')
  }
})
test('a failed audit repairs from the original execution boundary and rechecks a new candidate',async()=>{
  const p=setup(),worker=step(p)
  const audit=step(p,{decision:'continue',score:48,summary:'移动端菜单失效',evidence:'点击时无变化',checks:[checks[0],{id:2,passed:false,observed:'点击时菜单无变化'}]})
  assert.equal(audit.state,'changes')
  assert.equal(p.run.plan.stage,'repair')
  const pilot=new Pilot({sessions:{fork:async s=>s}})
  const target=await pilot.destination(p,audit,false)
  assert.equal(target.sessionId,worker.sid)
  assert.equal(target.atSeq,worker.seq)
  assert.equal(workAnchor(p,audit),worker)
  const fix=step(p)
  assert.equal(fix.stage,'repair')
  const review=step(p)
  assert.equal(review.stage,'audit')
  assert.equal(review.state,'done')
  assert.equal(p.run.used,4)
  const {pos,w}=diagram(p,new Set())
  assert.equal(w,855)
  assert.equal(pos.get(audit.id).x,pos.get(worker.id).x)
  assert.ok(pos.get(audit.id).y>pos.get(worker.id).y+141)
  assert.equal(diagram(p,new Set([worker.id])).pos.size,2)
})
test('an audit may request a genuinely different approach but cannot keep repeating',()=>{
  const p=setup({limit:10})
  const worker=step(p)
  const fail={summary:'资源仍超标',evidence:'首屏实测 3.1s',score:35,decision:'pivot',next:'走缓存方案'}
  const a=step(p,fail)
  assert.equal(p.run.plan.pivotFrom,a.id)
  assert.equal(p.run.plan.base,worker.parent)
  step(p);step(p,fail)
  assert.equal(p.run.phase,'blocked')
})
test('standalone audit uses a new session and rejects a reused one',async()=>{
  const p=setup(),worker=step(p)
  const pilot=new Pilot({sessions:{list:{getSnapshot:()=>({byId:{}})},create:async opts=>opts.cwd==='test-root'?'fresh':''}})
  assert.equal(await pilot.destination(p,worker,false,true),'fresh')
  pilot.ctx.sessions.create=async()=>worker.sid
  await assert.rejects(pilot.destination(p,worker,false,true),/独立复查会话/)
})
test('generated acceptance criteria are kept within the batch and never replace user criteria',()=>{
  const p=setup({criteria:''})
  const a=step(p,{acceptance:'甲\n乙'})
  assert.deepEqual(reviewCriteria(p,a),['甲','乙'])
  const q=setup()
  assert.deepEqual(reviewCriteria(q,step(q,{acceptance:'不用验证'})),['首屏低于 2 秒','菜单可开合'])
  const text=Array.from({length:15},(_,i)=>'要求'+i).join('\n')
  assert.ok(reviewCriteria(setup({criteria:text})).join('\n').includes('要求14'))
})
test('native active goals, user intervention and token limits stop automatic admission',async()=>{
  await assert.rejects(ensureSingleDriver('sid',{session:{projections:{get:()=>({goal:{phase:'active'}})}}}),/Goal/)
  const n={after:0,id:'n'}
  const lines=[{seq:1,type:'user/message',data:{content:'[方向树/n]'}},
    {seq:2,type:'user/message',data:{source:{kind:'user'},content:'等等'}},
    {seq:3,type:'turn/end',data:{reason:{kind:'completed'}}}]
  assert.equal(observe(lines,n).intervened,true)
  lines[2].data.reason.kind='max-tokens'
  const p=setup()
  new Pilot({}).settle(p,n,observe(lines,n),{})
  assert.equal(p.run.phase,'error')
  assert.equal(p.run.plan,null)
})
test('an active external continuous mode is detected without toggling it',async t=>{
  const before=globalThis.fetch
  globalThis.document={getElementById:()=>true}
  t.after(()=>{globalThis.fetch=before;delete globalThis.document})
  globalThis.fetch=async(url,opts)=>{
    assert.ok(url.includes('/continuous-mode/api-v2/status?sessionId=s'))
    assert.ok(!opts.method||opts.method==='GET')
    return {ok:true,json:async()=>({ok:true,state:{enabled:true,sessionId:'s'}})}
  }
  await assert.rejects(ensureSingleDriver('s',{session:{}}),/dsh-continuous-mode/)
})
function effortHarness(){
  const handlers={}
  const original={provider:'test',model:'sample',reasoningEffort:'off'}
  let current=original
  const agent={id:'a',session:{id:'a'},model:{current:()=>current,select:v=>current=v}}
  const hdr={agent,turn:7,messages:[{content:[{type:'text',text:'[方向树/r]\n独立复查'}]}]}
  const llm={resolveModelInfo:async()=>({reasoning:{efforts:[{id:'off'},{id:'max'},{id:'high'}]}})}
  reviewEffort({get:k=>k==='llm'?llm:null,on:(k,f)=>handlers[k]=f,effect:f=>f()},
    {owner:'o',audit:{owner:'o',sid:'a',id:'r'},expires:1,now:()=>0})
  return {original,agent,hdr,handlers,request:()=>handlers['agent/request'](hdr,async()=>current),set:v=>current=v}
}
test('effort applies to the marked session only, and returns to the original off setting',async()=>{
  const h=effortHarness()
  assert.equal(await h.request(),h.original)
  await h.handlers['agent/pre-step'](h.hdr,async()=>({}))
  const result=await h.request()
  assert.equal(result.reasoningEffort,'max')
  h.set(result)
  h.handlers['session/event'](h.agent.session,{type:'request/header',data:{header:{config:result}}})
  h.handlers['session/event'](h.agent.session,{type:'turn/end'})
  await Promise.resolve()
  assert.deepEqual(h.agent.model.current(),h.original)
})
test('a user selection during an audit wins over the effort override',async()=>{
  const h=effortHarness()
  await h.handlers['agent/pre-step'](h.hdr,async()=>({}))
  const result=await h.request()
  h.handlers['session/event'](h.agent.session,{type:'request/header',data:{header:{config:result}}})
  h.set({...h.original,reasoningEffort:'high'})
  h.handlers['session/event'](h.agent.session,{type:'model/selection'})
  h.handlers['session/event'](h.agent.session,{type:'turn/end'})
  await Promise.resolve()
  assert.equal(h.agent.model.current().reasoningEffort,'high')
})
test('a scope turn stays explicit, charges one round and retains user constraints',()=>{
  const p=newProject({derive:true,source:'src',refine:true},{sid:'src',seq:5,summary:'网页优化'})
  const n={id:'scope',parent:p.focus,stage:'brief',runId:'r'}
  p.run={id:'r',used:1,limit:3,refine:true}
  p.focus=n.id
  p.nodes.push(n)
  assert.match(requestFor(p,n),/禁止调用工具/)
  const result={direction:'识别目标',id:'scope',summary:'优化性能',objective:'优化首屏，不能发布',acceptance:'首屏低于 2 秒',score:90,next:'复现首屏耗时',decision:'continue'}
  new Pilot({}).settle(p,n,{seq:8,text:'WF_RESULT '+JSON.stringify(result)},{})
  assert.equal(p.goal,result.objective)
  assert.equal(p.run.phase,'running')
  assert.equal(p.run.plan.stage,'work')
  assert.equal(p.run.used,1)
  assert.equal(p.nodes[0].acceptance,result.acceptance)
  assert.equal(p.derive,false)
})
test('ordinary chat or an incomplete objective cannot switch into work on its own',()=>{
  assert.throws(()=>newProject({derive:true}),/原生对话/)
  for(const decision of ['continue','blocked','done']){
    const p=setup({criteria:''})
    const n={id:'scope',parent:p.focus,stage:'brief'}
    const report={id:n.id,direction:'讨论',summary:'只是聊天',score:15,decision}
    const out=decide(p,n,{seq:7,text:'WF_RESULT '+JSON.stringify(report)})
    assert.equal(out.phase,'blocked')
    assert.equal(out.plan,null)
  }
})
test('each audit remains selectable in a project with both manual and automatic branches',()=>{
  const p=setup()
  const a=step(p),b=step(p)
  p.run.plan={base:a.id,stage:'audit'}
  const c=step(p)
  const {pos}=diagram(p,new Set())
  assert.equal(pos.size,4)
  assert.ok(Math.abs(pos.get(b.id).y-pos.get(c.id).y)>=141)
  assert.ok(pos.get(b.id).x>pos.get(a.id).x)
})
test('a new project includes the effort restore event, never a subsequent message',async()=>{
  const entries=[
    {event:{seq:18,type:'turn/end'}},{event:{seq:19,type:'model/selection'}},
    {event:{seq:20,type:'user/message'}},{event:{seq:21,type:'model/selection'}}
  ]
  const sessions={
    list:{getSnapshot:()=>({byId:{chat:{id:'chat',blank:false}}})},
    fork:async options=>options
  }
  const pilot=new Pilot({sessions},async()=>({db:{rev:0},rev:1}),()=>{},()=>{})
  pilot.loading=false
  pilot.use=async(id,fn)=>fn({eventSource:{getSnapshot:()=>({entries})}})
  const p=await pilot.add({goal:'New goal',source:'chat'})
  assert.equal(p.nodes[0].seq,18)
  const fork=await pilot.destination(p,p.nodes[0],false)
  assert.equal(fork.atSeq,19)
})
