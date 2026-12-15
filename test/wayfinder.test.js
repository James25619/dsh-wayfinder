import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,readFile,writeFile,unlink,rmdir} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {GraphStore} from '../index.js'
import {newProject,decide,observe,requestFor,readReport,pathTo,Pilot} from '../src/engine.js'
function project(prefs={}){
  const p=newProject({goal:'测试项目',...prefs})
  p.run={id:'r',used:0,auto:p.auto,threshold:p.threshold,limit:p.limit,phase:'running'}
  return p
}
function evalTurn(p,overrides={},options={}){
  const r=p.run
  const n={id:'n'+(++r.used),parent:r.plan?.base||p.focus,runId:r.id,requested:r.plan?.step,pivotFrom:r.plan?.pivotFrom}
  p.focus=n.id;p.nodes.push(n)
  const report={id:n.id,direction:n.requested||'方法一',score:80,summary:'第'+r.used+'步通过',decision:'continue',evidence:'实测 2 秒',next:'方法二',alternatives:['方法三','方法四'],...overrides}
  Object.assign(r,decide(p,n,{seq:10*r.used,text:'结果\nWF_RESULT '+JSON.stringify(report),...options}))
  return n
}
test('projects have independent bounds and defaults',()=>{
  assert.equal(project().limit,4)
  assert.equal(project({limit:1000}).limit,100)
  assert.equal(project({limit:0}).limit,1)
  assert.equal(project({threshold:102}).threshold,100)
  assert.throws(()=>newProject({goal:'  '}))
})
test('low score pivots to sibling, keeps evidence and avoids the failed route',()=>{
  const p=project()
  const a=evalTurn(p)
  const b=evalTurn(p,{score:45})
  assert.equal(b.state,'pivot')
  assert.equal(p.run.plan.base,a.id)
  const c=evalTurn(p,{score:95,decision:'done'})
  assert.equal(c.requested,'方法三')
  assert.equal(c.pivotFrom,b.id)
  assert.deepEqual(pathTo(p,c.id).map(n=>n.id),[p.nodes[0].id,a.id,c.id])
  assert.ok(requestFor(p,c).includes('45分'))
  assert.equal(p.run.phase,'done')
})
test('model can select a high-score pivot, switch can be disabled',()=>{
  const p=project()
  evalTurn(p,{decision:'pivot',score:85})
  assert.equal(p.run.plan.step,'方法二')
  const x=project({auto:false})
  const a=evalTurn(x,{decision:'pivot',score:35})
  assert.equal(x.run.plan.base,a.id)
  assert.ok(!x.run.plan.pivotFrom)
})
test('done needs evidence, repeated stalling stops even with budget',()=>{
  const p=project({limit:30})
  evalTurn(p,{decision:'done',evidence:'尚未测试'})
  assert.equal(p.run.phase,'running')
  for(let i=0;i<3;i++)evalTurn(p,{score:14})
  assert.equal(p.run.phase,'blocked')
})
test('an external intervention, a blocked result, or the wrong report ID cannot trigger more work',()=>{
  for(const [report,opts] of [[{}, {intervened:true}],[{decision:'blocked'},{}],[{id:'stale'},{}],[{score:1000},{}],[{}, {text:'请先授权'}],[{}, {text:'普通回答',intervened:true}]]){
    const p=project()
    evalTurn(p,report,opts)
    assert.equal(p.run.phase,'blocked')
  }
  assert.equal(readReport('WF_RESULT {"id":"stale"}','n'),null)
})
test('plain text gets at most one re-evaluation',()=>{
  const p=project()
  evalTurn(p,{}, {text:'正在优化'})
  assert.equal(p.run.phase,'running')
  evalTurn(p,{}, {text:'继续优化'})
  assert.equal(p.run.phase,'blocked')
})
test('only the matching completed DSH turn can be consumed',()=>{
  const n={id:'n',after:4}
  const event=(seq,type,data)=>({seq,type,data})
  const end=seq=>event(seq,'turn/end',{reason:{kind:'completed'}})
  const user=(seq,text)=>event(seq,'user/message',{content:[{type:'text',text}]})
  const events=[user(1,'[方向树/n]'),end(3),user(5,'other'),end(6)]
  assert.equal(observe(events,n),null)
  events.push(user(7,'[方向树/n]'),event(8,'assistant/message',{message:{content:[{type:'text',text:'ok'}]}}))
  assert.ok(observe(events,n).waiting)
  assert.ok(observe([...events,event(9,'turn/end',{reason:{kind:'aborted'}})],n).error)
  events.push(end(10))
  assert.deepEqual(observe(events,n),{seq:10,text:'ok',intervened:false})
  assert.equal(observe([...events,user(11,'manual')],n).intervened,true)
})
test('branching uses the recorded turn end, not later messages in the same chat',async()=>{
  const ctx={sessions:{fork:async opts=>opts}}
  const pilot=new Pilot(ctx)
  const branch=await pilot.destination(project(),{sid:'a',seq:34},false)
  assert.deepEqual(branch,{sessionId:'a',atSeq:34,increaseTitle:false})
})
test('a partial round can be reconciled without resending or starting another turn',async()=>{
  const p=project()
  const n={id:'aaa',sid:'b',parent:p.focus,after:2,runId:'r'}
  p.nodes.push(n);p.run.active=n.id;p.run.used=1
  const data=[{seq:3,type:'user/message',data:{content:'[方向树/aaa]'}},
    {seq:4,type:'assistant/message',data:{message:{content:'WF_RESULT '+JSON.stringify({id:n.id,summary:'局部完成',score:73,direction:'A',decision:'continue',evidence:'通过 2 项'})}}},
    {seq:5,type:'turn/end',data:{reason:{kind:'completed'}}}]
  const pilot=new Pilot({sessions:{list:{getSnapshot:()=>({byId:{b:{}}})}}},async()=>({db:{rev:0},rev:1}),()=>{},()=>{})
  pilot.loading=false
  pilot.use=async(id,fn)=>fn({eventSource:{getSnapshot:()=>({entries:data.map(event=>({type:'durable',event}))})}})
  await pilot.reconcile(p)
  assert.equal(p.run.active,null)
  assert.equal(p.run.phase,'paused')
  assert.equal(n.seq,5)
  assert.equal(p.run.used,1)
})
test('pause or stop does not cancel an unrelated user message',async()=>{
  let cancelled=0
  const entries=[{seq:2,type:'user/message',data:{content:'[方向树/n]'}},{seq:3,type:'user/message',data:{content:'手工操作'}}].map(event=>({event}))
  const b={eventSource:{getSnapshot:()=>({entries})},session:{cancel:async()=>{cancelled++;return {ok:true}}}}
  const pilot=new Pilot({},null,()=>{},()=>{})
  pilot.job={live:{b,n:{id:'n',after:1}},admitted:true}
  await pilot.pause(true)
  assert.equal(cancelled,0)
  entries.pop()
  await pilot.cancelOwn(pilot.job)
  await pilot.cancelOwn(pilot.job)
  assert.equal(cancelled,1)
})
test('persistent graph, window lease, stale revision, invalid graph and corrupt file',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'wayfinder-test-')),file=join(dir,'tree.json')
  t.after(async()=>{await unlink(file);await rmdir(dir)})
  let clock=0
  const store=new GraphStore(file,()=>clock)
  const op=(op,owner='a',db)=>store.dispatch({op,db,owner})
  const {db}=await op('read')
  db.projects.push(project())
  await op('claim')
  await assert.rejects(op('claim','other'),{status:409})
  assert.equal((await op('read','other')).busy,true)
  assert.equal((await op('save','a',db)).rev,1)
  await assert.rejects(op('save','a',db),{status:409})
  const second=await new GraphStore(file).read()
  assert.equal(second.projects[0].goal,'测试项目')
  second.projects[0].nodes[0].parent='loop'
  await assert.rejects(op('save','a',second),{status:422})
  clock=101000
  await op('claim','other')
  await assert.rejects(op('pulse'),{status:409})
  await writeFile(file,'corrupt')
  await assert.rejects(op('save','other',db),{status:500})
  assert.equal(await readFile(file,'utf8'),'corrupt')
})
