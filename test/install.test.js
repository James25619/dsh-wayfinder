import test from 'node:test'
import {strict as assert} from 'node:assert'
import {spawnSync} from 'node:child_process'
import {mkdtempSync,mkdirSync,readFileSync,writeFileSync,realpathSync,rmSync,unlinkSync,lstatSync,existsSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {join,dirname} from 'node:path'
import {tmpdir} from 'node:os'

const script=fileURLToPath(new URL('../install.mjs',import.meta.url))
function fixture(t,lock){
  const parent=realpathSync(tmpdir())
  const home=mkdtempSync(join(parent,'dsh-wayfinder-test-'))
  const profile=join(home,'profiles','desktop')
  const link=join(profile,'node_modules','dsh-wayfinder')
  const file=join(profile,'package.json'),yaml=join(profile,'pnpm-lock.yaml')
  mkdirSync(profile,{recursive:true})
  const manifest={name:'dsh-profile-desktop',private:true,dependencies:{},dsh:{profile:{bundles:['existing']}}}
  writeFileSync(file,JSON.stringify(manifest))
  if(lock)writeFileSync(yaml,lock)
  t.after(()=>{
    if(dirname(realpathSync(home))!==parent||!home.startsWith(join(parent,'dsh-wayfinder-test-')))throw Error('Invalid temp path')
    if(lstatSync(link,{throwIfNoEntry:false})?.isSymbolicLink())unlinkSync(link)
    rmSync(home,{recursive:true,force:true})
  })
  const run=(args=[],expected=0)=>{
    const r=spawnSync(process.execPath,[script,...args],{env:{...process.env,DSH_HOME:home},encoding:'utf8',windowsHide:true})
    assert.equal(r.status,expected,r.stderr)
  }
  return {run,link,home,file,yaml,profile,config:()=>JSON.parse(readFileSync(file,'utf8'))}
}
test('the installer registers and disables the local bundle without changing other plugins',t=>{
  const lock="lockfileVersion: '9.0'\n\nimporters:\n\n  .:\n    dependencies:\n      existing:\n        specifier: ^2.0.0\n        version: 2.1.0\n\npackages:\n"
  const f=fixture(t,lock)
  f.run()
  f.run(['--check'])
  const installed=readFileSync(f.yaml,'utf8')
  assert.ok(installed.includes('      existing:\n        specifier: ^2.0.0\n        version: 2.1.0'))
  assert.equal(realpathSync(f.link),realpathSync(join(f.home,'plugins','dsh-wayfinder')))
  f.run()
  assert.equal(readFileSync(f.yaml,'utf8'),installed)
  assert.deepEqual(f.config().dsh.profile.bundles,['existing','dsh-wayfinder'])
  const data=join(f.home,'wayfinder','trees.json')
  writeFileSync(data,'preserve')
  f.run(['--disable'])
  assert.deepEqual(f.config().dsh.profile.bundles,['existing'])
  f.run()
  assert.equal(readFileSync(data,'utf8'),'preserve')
})
test('fresh profiles with an empty or absent lockfile are accepted',t=>{
  for(const lock of [null,"lockfileVersion: '9.0'\r\n\r\nimporters:\r\n\r\n  .: {}\r\n"]){
    const f=fixture(t,lock)
    f.run()
    f.run(['--check'])
    if(lock)assert.match(readFileSync(f.yaml,'utf8'),/dependencies:\r\n      dsh-wayfinder:/)
    else assert.ok(!existsSync(f.yaml))
  }
})
test('an existing same-name dependency from another source is not overwritten',t=>{
  const f=fixture(t,null)
  const pkg=f.config()
  pkg.dependencies['dsh-wayfinder']='github:other/repo'
  writeFileSync(f.file,JSON.stringify(pkg))
  f.run([],1)
  assert.deepEqual(f.config(),pkg)
  assert.ok(!existsSync(f.link))
})
