import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {fileURLToPath} from 'node:url'
import {randomUUID} from 'node:crypto'

// Local bundle install. Never reinstall other packages or write to user credentials.
const here=path.dirname(fileURLToPath(import.meta.url))
const key='dsh-wayfinder'
const home=path.resolve(process.env.DSH_HOME||path.join(os.homedir(),'.dsh'))
const profile=path.join(home,'profiles','desktop')
const dir=path.join(home,'plugins',key)
const modules=path.join(profile,'node_modules')
const junction=path.join(modules,key)
const file=path.join(profile,'package.json'),lock=path.join(profile,'pnpm-lock.yaml')
const spec='link:../../plugins/'+key
const args=process.argv.slice(2)
if(args.length>1||args.some(x=>!['--check','--disable'].includes(x)))throw Error('用法 node install.mjs [--check | --disable]')
const check=args.includes('--check'),disable=args.includes('--disable')
const read=f=>fs.readFileSync(f,'utf8')
const stat=f=>fs.lstatSync(f,{throwIfNoEntry:false})
const parse=s=>JSON.parse(s.replace(/^\uFEFF/,''))
const same=(a,b)=>path.relative(fs.realpathSync.native(a),fs.realpathSync.native(b))===''
const must=(ok,why)=>{if(!ok)throw Error(why)}
const ordinary=f=>{if(stat(f))must(!stat(f).isSymbolicLink(),'发现重定向路径，停止安装 '+f)}
const atom=(f,s)=>{
  const t=path.join(path.dirname(f),'.dsh-wayfinder-'+randomUUID()+'.tmp')
  fs.writeFileSync(t,s,{flag:'wx',mode:0o600})
  try{fs.renameSync(t,f)}catch(e){fs.unlinkSync(t);throw e}
}
must(fs.existsSync(file),'未发现 DSH Desktop 配置 '+file)
for(const f of [profile,modules,dir,path.dirname(dir),file,lock])ordinary(f)
const original=read(file),pkg=parse(original)
const bundles=pkg.dsh?.profile?.bundles,dep=pkg.dependencies
must(Array.isArray(bundles)&&dep&&pkg.private,'未识别的 DSH Desktop 配置。')
must(dep[key]==null||dep[key]===spec,'同名插件来自其他位置，未替换。')
if(stat(junction))must(stat(junction).isSymbolicLink()&&fs.existsSync(dir)&&fs.existsSync(junction)&&same(junction,dir),'同名模块已存在，未覆盖。')
if(stat(dir)&&fs.readdirSync(dir).length){
  must(fs.existsSync(path.join(dir,'package.json'))&&parse(read(path.join(dir,'package.json'))).name===key,'目标目录属于其他软件，未覆盖。')
}
const files=['package.json','index.js','client.js','cordis.patch.yml','README.md']
const src=new Map(files.map(name=>[name,fs.readFileSync(path.join(here,name))]))
must(parse(src.get('package.json').toString()).name===key,'安装包无效。')
const diff=files.filter(name=>{
  const dest=path.join(dir,name)
  ordinary(dest)
  return !fs.existsSync(dest)||!fs.readFileSync(dest).equals(src.get(name))
})
const lockOriginal=fs.existsSync(lock)?read(lock):''
function withLink(s){
  if(!s)return s
  const nl=s.includes('\r\n')?'\r\n':'\n'
  const lines=s.split(nl)
  const imp=lines.indexOf('importers:')
  must(imp>=0&&/^lockfileVersion: ['"]?9\./.test(lines[0]),'锁文件结构不兼容。')
  const empty=lines.indexOf('  .: {}',imp+1)
  if(empty!==-1)lines.splice(empty,1,'  .:','    dependencies:')
  const root=lines.indexOf('  .:',imp+1)
  must(root>imp,'锁文件缺少桌面配置对应的根条目。')
  let start=root+1
  while(start<lines.length&&/^    /.test(lines[start])&&!/^    dependencies:(?: \{\})?$/.test(lines[start]))start++
  if(lines[start]==='    dependencies: {}')lines[start]='    dependencies:'
  if(lines[start]!=='    dependencies:'){
    start=root+1
    lines.splice(start,0,'    dependencies:')
  }
  let end=start+1
  while(end<lines.length&&/^ {6,}\S/.test(lines[end]))end++
  const section=lines.slice(start+1,end)
  const i=section.indexOf('      '+key+':')
  const block=['      '+key+':','        specifier: '+spec,'        version: '+spec]
  if(i!==-1){
    must(block.every((l,n)=>l===section[i+n]),'锁文件中的同名模块指向其他来源。')
    return s
  }
  const at=section.findIndex(l=>/^      \S/.test(l)&&l>block[0])
  lines.splice(at<0?end:start+1+at,0,...block)
  return lines.join(nl)
}
const lockNew=disable?lockOriginal:withLink(lockOriginal)
if(check){
  must(dep[key]===spec&&bundles.filter(x=>x===key).length===1&&stat(junction)&&!diff.length&&lockNew===lockOriginal,'需要重新安装或启用。')
  console.log('已核对桌面插件注册、目录联接、锁文件和全部运行文件。')
  console.log(dir)
  process.exit(0)
}
if(disable){
  pkg.dsh.profile.bundles=bundles.filter(name=>name!==key)
}else{
  dep[key]=spec
  if(!bundles.includes(key))bundles.push(key)
}
const nl=original.includes('\r\n')?'\r\n':'\n'
const next=JSON.stringify(pkg,null,2).replace(/\n/g,nl)+(original.endsWith('\n')?nl:'')
if(original===next&&lockNew===lockOriginal&&(disable||(!diff.length&&stat(junction)))){
  console.log(disable?'已停用。':'已经安装且启用。')
  process.exit(0)
}
const backup=path.join(home,'wayfinder','install-backups',new Date().toISOString().replace(/[:.]/g,'-'))
ordinary(path.join(home,'wayfinder'));ordinary(path.dirname(backup))
fs.mkdirSync(backup,{recursive:true})
fs.copyFileSync(file,path.join(backup,'package.json'),fs.constants.COPYFILE_EXCL)
if(lockOriginal)fs.copyFileSync(lock,path.join(backup,'pnpm-lock.yaml'),fs.constants.COPYFILE_EXCL)
console.log('备份位置',backup)
const changed=[]
const change=(f,data)=>{
  const old=fs.existsSync(f)?fs.readFileSync(f):null
  atom(f,data);changed.push([f,old])
}
let linked=false
try{
  if(!disable){
    fs.mkdirSync(dir,{recursive:true})
    fs.mkdirSync(modules,{recursive:true})
    for(const name of diff){
      const dest=path.join(dir,name)
      if(fs.existsSync(dest))fs.copyFileSync(dest,path.join(backup,'previous-'+name))
      change(dest,src.get(name))
    }
    if(!stat(junction)){
      fs.symlinkSync(dir,junction,process.platform==='win32'?'junction':'dir')
      linked=true
    }
    must(same(junction,dir),'联接验证失败。')
  }
  must(read(file)===original&&(!lockOriginal||read(lock)===lockOriginal),'安装中配置已被其他程序修改，已停止。')
  if(lockNew!==lockOriginal)change(lock,lockNew)
  if(original!==next)change(file,next)
  must(read(file)===next&&(!lockNew||read(lock)===lockNew),'写入后验证失败。')
  console.log(disable?'已停用方向树，保留历史。':'已启用方向树 '+dir)
}catch(e){
  if(linked&&stat(junction)?.isSymbolicLink()&&same(junction,dir))fs.unlinkSync(junction)
  for(const [f,old] of changed.reverse()){
    if(old)atom(f,old)
    else if(stat(f)?.isFile())fs.unlinkSync(f)
  }
  throw e
}
