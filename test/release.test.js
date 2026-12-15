import test from 'node:test'
import assert from 'node:assert/strict'
import {newProject,requestFor,readReport,decide} from '../src/engine.js'
import {findNodes,diagram,traceMarkdown} from '../src/trace.js'
import {readFile} from 'node:fs/promises'
import {GraphStore, apply} from '../index.js'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'

function scenario(){
  const p=newProject({goal:'缩短首屏时间',criteria:'实测低于 2 秒',cwd:'private-path'})
  p.run={id:'r',used:0,limit:12,auto:true,threshold:60,phase:'running'}
  return p
}
function turn(p,extra={}){
  const i=++p.run.used
  const n={id:'n'+i,runId:'r',sid:'private-id',direction:'第'+i+'步',parent:p.run.plan?.base||p.focus}
  p.nodes.push(n)
  p.focus=n.id
  const report={id:n.id,direction:n.direction,score:90,decision:'continue',summary:'第'+i+'轮改进',evidence:'验证 '+i+' 项',...extra}
  Object.assign(p.run,decide(p,n,{text:'WF_RESULT '+JSON.stringify(report),seq:i}))
  return n
}
test('criteria survive round changes and are included in every prompt',()=>{
  const p=scenario()
  const a=turn(p)
  const b=turn(p)
  for(const n of [a,b])assert.ok(requestFor(p,n).includes(p.criteria))
  assert.equal(findNodes(p,'实测')[0],p.nodes[0].id)
})
test('a fenced or bold report parses, a template or stale report does not',()=>{
  const r={id:'abc',direction:'方法',score:78,decision:'continue',summary:'改进了 WF_RESULT 解析'}
  const data=JSON.stringify(r)
  assert.equal(readReport('**WF_RESULT**：\n```json\n'+data+'\n```','abc').score,78)
  assert.equal(readReport('WF_RESULT '+data+'\nWF_RESULT '+data.replace('abc','xyz'),'abc'),null)
  assert.equal(readReport('WF_RESULT '+JSON.stringify({...r,direction:'实际采用的方向'}),'abc'),null)
})
test('no early success from hollow positive or negative verification statements',()=>{
  for(const evidence of ['未通过','未实际验证','无法确认','通过','未进行测试','验收测试失败','unverified']){
    const p=scenario()
    const n=turn(p,{score:99,decision:'done',evidence})
    assert.notEqual(n.state,'done',evidence)
    assert.match(p.run.plan.step,/验收/)
  }
  const p=scenario()
  turn(p,{evidence:'未执行'})
  const second=turn(p,{evidence:'待验收'})
  assert.equal(second.state,'pivot')
})
test('loop detection also catches A-B-A results',()=>{
  const p=scenario()
  const a=turn(p)
  turn(p)
  assert.equal(turn(p,{summary:a.summary,evidence:a.evidence}).state,'pivot')
})
test('full width text, multiple keywords and node numbers are supported',()=>{
  const p=scenario(),a=turn(p,{direction:'页面 CSS',evidence:'样式验证通过'})
  turn(p)
  assert.deepEqual(findNodes(p,'Ｃｓｓ 验证'),[a.id])
  assert.deepEqual(findNodes(p,'#01'),[a.id])
  assert.deepEqual(findNodes(p,'#211'),[])
})
test('search ranks an actual direction before a suggested direction',()=>{
  const p=scenario(),a=turn(p,{next:'压缩首屏图片'}),b=turn(p,{direction:'压缩首屏图片'})
  assert.deepEqual(findNodes(p,'压缩首屏'),[b.id,a.id])
})
test('Markdown follows selected ancestry and keeps literal text out of HTML',()=>{
  const p=scenario()
  turn(p,{direction:'共同祖先'})
  turn(p,{score:13,direction:'另一条方法'})
  const c=turn(p,{direction:'选中的路线',summary:'第一行\r\n<script>alert(1)</script>'})
  const out=traceMarkdown(p,c.id)
  assert.match(out,/共同祖先/)
  assert.match(out,/选中的路线/)
  assert.doesNotMatch(out,/另一条方法|private-|^<script>/m)
  assert.match(out,/^    <script>/m)
})
test('layout handles deep histories and branch folding without recursion',()=>{
  const p=scenario()
  for(let i=1;i<=12000;i++)p.nodes.push({id:String(i),parent:p.nodes.at(-1).id})
  const tree=diagram(p,new Set())
  assert.equal(tree.pos.size,12001)
  assert.equal(tree.h,141)
  assert.equal(tree.w,305*12000+245)
  assert.equal(diagram(p,new Set(['7'])).pos.size,8)
})
test('expired lease cannot commit over another window',async()=>{
  let time=0
  const store=new GraphStore(join(tmpdir(),randomUUID(),'trees.json'),()=>time)
  await store.dispatch({op:'claim',owner:'a'})
  time=110000
  await assert.rejects(store.dispatch({op:'save',owner:'a',db:{schema:1,rev:0,projects:[]}}),{status:409})
})
test('invalid status, foreign IDs and a modified budget are rejected',async()=>{
  const store=new GraphStore(join(tmpdir(),randomUUID(),'trees.json'))
  await store.dispatch({op:'claim',owner:'a'})
  for(const damage of [p=>p.run.phase='abc',p=>p.run.active='missing',p=>p.run.used=101,p=>p.nodes[0].state='injected']){
    const p=scenario();damage(p)
    await assert.rejects(store.dispatch({op:'save',owner:'a',db:{schema:1,rev:0,projects:[p]}}),{status:422})
  }
})
test('storage endpoint requires local origin and explicit client headers',async t=>{
  let handler
  apply({effect:cb=>cb(),webServer:{register:r=>{handler=r.handler}}},{dataFile:join(tmpdir(),randomUUID(),'trees.json')})
  const server=createServer(handler)
  t.after(()=>server.close())
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const host='http://127.0.0.1:'+server.address().port
  const req=async headers=>fetch(host+'/wayfinder/store',{headers:{'content-type':'application/json',...headers},method:'POST',body:'{"op":"read","owner":"ui"}'})
  assert.equal((await req({origin:host})).status,403)
  assert.equal((await req({origin:'https://external.invalid','x-dsh-wayfinder':'1'})).status,403)
  assert.equal((await req({origin:host,'x-dsh-wayfinder':'1'})).status,200)
})
test('prebuilt plugin is reproducible and has no browser runtime imports',async()=>{
  const read=path=>readFile(new URL('../'+path,import.meta.url),'utf8')
  const text=await read('client.js')
  for(const file of ['refine','engine','ui','trace']){
    const src=await read('src/'+file+'.js')
    assert.ok(text.includes(src.replace(/^import .+$/gm,'').replace(/^export \{.+$/gm,'').replace(/^export /gm,'')))
  }
  assert.ok(text.includes(JSON.stringify(await read('src/style.css'))))
  assert.doesNotMatch(text,/^\s*import /m)
})
