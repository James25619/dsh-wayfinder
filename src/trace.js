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
    const rating=n.score==null?'未评分':(n.stage==='audit'?'独立复查 ':n.stage==='repair'?'修正复测 ':'自评 ')+n.score+' / 100'
    const from=n.pivotFrom?' · 从节点 '+number.get(n.pivotFrom)+' 换向':''
    out.push(label+' · '+rating+from)
    if(n.acceptance&&!p.criteria)out.push('**拟定验收要点**',literal(n.acceptance))
    for(const c of n.checks||[])out.push(c.passed?'**通过**':'**未通过**',literal([c.item,c.observed].filter(Boolean).join('\n')))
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
    const content=[i===0?p.goal:'',i===0?p.criteria:'',n.direction,n.requested,n.summary,n.evidence,n.next,n.reason,n.switchReason,n.acceptance,n.artifact,...(n.checks||[]).flatMap(c=>[c.item,c.observed])]
      .join(' ').normalize('NFKC').toLowerCase()
    if(terms.every(t=>content.includes(t)))records.push(n.id)
  })
  return titles.concat(records)
}

// Group an execution with its sole audit in a vertical pair. Both rows remain
// individually selectable. Other branches always get separate vertical lanes.
export function diagram(p,hidden){
  const children=new Map(p.nodes.map(n=>[n.id,[]])),pos=new Map(),blocks=new Map()
  p.nodes.forEach((n,i)=>{if(i)children.get(n.parent)?.push(n)})
  const visible=n=>hidden.has(n.id)?[]:children.get(n.id)
  // Parents precede children in the graph on disk, so neither pass needs recursion.
  for(let i=p.nodes.length-1;i>=0;i--){
    const n=p.nodes[i],kids=visible(n)
    const pair=kids.length===1&&kids[0].stage==='audit'?kids[0]:null
    const next=pair?visible(pair):kids
    const rows=next.reduce((count,child)=>count+blocks.get(child.id).height,0)
    blocks.set(n.id,{next,pair,rows,height:Math.max(pair?2:1,rows)})
  }
  const stack=[[p.nodes[0],0,0]]
  let max=0
  while(stack.length){
    const [n,depth,top]=stack.pop()
    const {next,pair,height,rows}=blocks.get(n.id)
    const x=depth*305,y=(top+(height-(pair?2:1))/2)*183
    max=Math.max(x,max)
    pos.set(n.id,{x,y,n,paired:!!pair})
    if(pair)pos.set(pair.id,{x,y:y+183,n:pair,under:true})
    let cursor=top+(height-rows)/2
    for(const child of next){
      stack.push([child,depth+1,cursor])
      cursor+=blocks.get(child.id).height
    }
  }
  return {pos,children,w:max+245,h:(blocks.get(p.nodes[0].id).height-1)*183+141}
}
