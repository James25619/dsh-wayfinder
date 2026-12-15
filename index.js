import { mkdir, open, readFile, rename, rm } from 'node:fs/promises'
import { dirname } from 'node:path'
import { randomUUID } from 'node:crypto'

export const name = 'wayfinder'
export const inject = ['webServer']
const MAX_BYTES = 16 * 1024 * 1024
const failure = (status, message) => Object.assign(new Error(message),{status})
const validID = id => typeof id === 'string' && /^[A-Za-z0-9_-]{1,96}$/.test(id)
const nodeStates=new Set(['root','pending','progress','done','blocked','pivot','unrated','error','stopped'])
const runStates=new Set(['running','paused','stopped','done','limit','blocked','error'])
const validNumber=(n,min,max)=>Number.isInteger(n)&&n>=min&&n<=max
const validPrefs=p=>validNumber(p.limit,1,100)&&validNumber(p.threshold,0,100)&&typeof p.auto==='boolean'
function validate(db) {
  const fail = () => { throw failure(422,'方向树数据格式异常，原文件未覆盖。') }
  if (db?.schema!==1 || !Number.isSafeInteger(db.rev) || db.rev<0 || !Array.isArray(db.projects)) fail()
  const ids=new Set()
  for (const p of db.projects) {
    if (!validID(p?.id)||ids.has(p.id)||typeof p.goal!=='string'||!p.goal.trim()||!Array.isArray(p.nodes)||!p.nodes.length||
        !validPrefs(p)||p.goal.length>3000||(p.criteria!=null&&(typeof p.criteria!=='string'||p.criteria.length>1200))) fail()
    ids.add(p.id)
    const nodes=new Set()
    for(const n of p.nodes) {
      if(!validID(n?.id)||nodes.has(n.id)||typeof n.direction!=='string'||!nodeStates.has(n.state)||
         (n.state==='root')!==(nodes.size===0)||(n.pivotFrom!=null&&!nodes.has(n.pivotFrom))||
         (n.score!=null&&!validNumber(n.score,0,100))||
         (n.alternatives!=null&&(!Array.isArray(n.alternatives)||n.alternatives.some(a=>typeof a!=='string')))||
         (nodes.size===0?n.parent!==null:!nodes.has(n.parent))||
         (n.seq!=null&&(!Number.isSafeInteger(n.seq)||n.seq<0))) fail()
      nodes.add(n.id)
    }
    if(!nodes.has(p.focus))fail()
    const r=p.run
    if(r!=null&&(!validID(r.id)||!validPrefs(r)||!validNumber(r.used,0,r.limit)||!runStates.has(r.phase)||
      (r.active!=null&&!nodes.has(r.active))||(r.plan!=null&&!nodes.has(r.plan.base))))fail()
  }
  return db
}

// Only graph data is persisted. There is deliberately no HTTP command, file path,
// prompt or tool execution endpoint. A local client explicitly initiates every run.
export class GraphStore {
  constructor(file,now=Date.now) {
    this.file=file
    this.now=now
    this.tail=Promise.resolve()
  }
  dispatch(body) {
    const task=this.tail.then(()=>this.handle(body))
    this.tail=task.catch(()=>{})
    return task
  }
  async read() {
    try { return validate(JSON.parse(await readFile(this.file,'utf8'))) }
    catch(error) {
      if(error.code==='ENOENT') return {schema:1,rev:0,projects:[]}
      throw failure(500,'无法读取方向树数据，已停止写入。请检查 wayfinder/trees.json。')
    }
  }
  async handle({op,owner,db}) {
    if(!validID(owner)) throw failure(400,'客户端标识无效')
    const now=this.now()
    if(this.expires<=now) this.owner=null
    const foreign=this.owner && this.owner!==owner
    if(op==='read') return {db:await this.read(),busy:!!foreign}
    if(foreign) throw failure(409,'另一窗口正在推进，结束后请点击刷新。')
    if(op==='release') {this.owner=null;return {ok:true}}
    if(op==='pulse'||op==='claim'){
      if(op==='pulse'&&this.owner!==owner) throw failure(409,'窗口已失去执行权，请刷新核对进度。')
      this.owner=owner; this.expires=now+100000
      return {ok:true}
    }
    if(op!=='save') throw failure(400,'不支持的操作')
    if(this.owner!==owner)throw failure(409,'当前窗口的执行权已过期，请刷新后同步项目。')
    validate(db)
    const temp=this.file+'.'+randomUUID()+'.tmp'
    const lock=this.file+'.lock'
    await mkdir(dirname(this.file),{recursive:true})
    let guard
    try{
      try{guard=await open(lock,'wx',0o600)}catch(e){if(e.code==='EEXIST')throw failure(409,'文件正在写入，请刷新。若上次异常退出，请先检查 trees.json.lock。'); throw e}
      const current=await this.read()
      if(current.rev!==db.rev) throw failure(409,'另一个窗口已更新方向树，请刷新后再操作。')
      const payload=JSON.stringify({...db,rev:current.rev+1})
      if(Buffer.byteLength(payload)>MAX_BYTES-256) throw failure(413,'记录达到 16 MB，请先导出并整理旧项目。')
      const fd=await open(temp,'wx',0o600)
      try{await fd.writeFile(payload);await fd.sync()}finally{await fd.close()}
      await rename(temp,this.file)
      if(this.owner===owner)this.expires=this.now()+100000
      return {rev:current.rev+1}
    }finally{
      if(guard){await guard.close();await rm(lock,{force:true})}
      await rm(temp,{force:true}).catch(()=>{})
    }
  }
}

export function apply(ctx,config) {
  const store=new GraphStore(config.dataFile)
  const handler=async (req,res)=>{
    const send=(code,body)=>{
      res.writeHead(code,{'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'})
      res.end(JSON.stringify(body))
    }
    try {
      const host=String(req.headers.host||'').toLowerCase()
      const origin=req.headers.origin
      if(!/^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/.test(host)||
        (origin && origin!=='http://'+host && origin!=='https://'+host)||
        req.headers['x-dsh-wayfinder']!=='1'||req.headers['sec-fetch-site']==='cross-site') throw failure(403,'仅支持本机同源访问')
      if(req.method!=='POST'||!/^application\/json\b/i.test(req.headers['content-type']||'')) throw failure(405,'请从 DSH 打开方向树')
      let size=0;const chunks=[]
      for await(const chunk of req){size+=chunk.length;if(size>MAX_BYTES)throw failure(413,'数据过大');chunks.push(chunk)}
      let body
      try{body=JSON.parse(Buffer.concat(chunks).toString())}catch{throw failure(400,'无效的 JSON')}
      send(200,await store.dispatch(body))
    }catch(e){send(e.status||500,{error:e.status?e.message:'本地存储异常，请检查目录写入权限。'})}
  }
  ctx.effect(()=>ctx.webServer.register({kind:'exact',path:'/wayfinder/store',handler}),'wayfinder: private graph storage')
}
