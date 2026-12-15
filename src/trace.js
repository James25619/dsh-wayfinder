import { pathTo } from './engine.js'

// Keep model-generated text literal in Markdown viewers. Do not export local
// session identifiers, the working directory, or sibling branches here.
export function traceMarkdown(p,id){
  const literal=text=>String(text||'').replace(/\r\n?|\u2028|\u2029/g,'\n').split('\n').map(line=>'    '+line).join('\n')
  const out=['# 方向树 · 路线记录','## 项目目标',literal(p.goal)]
  if(p.criteria)out.push('## 验收标准',literal(p.criteria))
  const number=new Map(p.nodes.map((n,i)=>[n.id,i]))
  const line=pathTo(p,id).slice(1)
  for(const n of line){
    const label='## 节点 '+String(number.get(n.id)).padStart(2,'0')
    const rating=n.score==null?'未评分':'自评 '+n.score+' / 100'
    const from=n.pivotFrom?' · 从节点 '+number.get(n.pivotFrom)+' 换向':''
    out.push(label+' · '+rating+from)
    for(const [key,value] of [['实际方向',n.direction],['执行结果',n.summary],['验证依据',n.evidence],['判断理由',n.reason],['换向原因',n.switchReason],['建议下一步',n.next]]){
      if(value)out.push('**'+key+'**',literal(value))
    }
  }
  return out.join('\n\n')+'\n'
}

export function findNodes(p,query){
  const q=String(query).trim().normalize('NFKC').toLowerCase()
  if(!q)return []
  if(/^#\d+$/.test(q)){
    const n=p.nodes[Number(q.slice(1))]
    return n?[n.id]:[]
  }
  const terms=q.split(/\s+/)
  const titles=[],records=[]
  p.nodes.forEach((n,i)=>{
    const title=(i===0?p.goal:n.direction).normalize('NFKC').toLowerCase()
    if(terms.every(t=>title.includes(t))){titles.push(n.id);return}
    const content=[i===0?p.goal:'',i===0?p.criteria:'',n.direction,n.requested,n.summary,n.evidence,n.next,n.reason,n.switchReason]
      .join(' ').normalize('NFKC').toLowerCase()
    if(terms.every(t=>content.includes(t)))records.push(n.id)
  })
  return titles.concat(records)
}

// Iterative post-order layout also handles very long, single-route projects.
export function diagram(p,hidden){
  const children=new Map(p.nodes.map(n=>[n.id,[]])),pos=new Map()
  p.nodes.forEach((n,i)=>{if(i)children.get(n.parent)?.push(n)})
  const stack=[[p.nodes[0],0,false]]
  let count=0,max=0
  while(stack.length){
    const [n,depth,visited]=stack.pop()
    const list=hidden.has(n.id)?[]:children.get(n.id)
    if(!visited&&list.length){
      stack.push([n,depth,true])
      for(let i=list.length-1;i>=0;i--)stack.push([list[i],depth+1,false])
      continue
    }
    const x=depth*305,y=list.length?(pos.get(list[0].id).y+pos.get(list.at(-1).id).y)/2:count++*183
    max=Math.max(x,max);pos.set(n.id,{x,y,n})
  }
  return {pos,children,w:max+245,h:(count-1)*183+141}
}
