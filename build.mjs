import {readFile, writeFile} from 'node:fs/promises'
const read = file => readFile(new URL(file,import.meta.url),'utf8')
const source = await Promise.all(['src/refine.js','src/engine.js','src/trace.js','src/ui.js'].map(read))
const client = `// Generated locally by build.mjs. No browser dependencies.
window.__ModuleLoader__.load({
  id: 'dsh-wayfinder',
  factory: () => {
    "use strict";
    const SHEET = ${JSON.stringify(await read('src/style.css'))}
    ${source.join('\n').replace(/^import .+$/gm,'').replace(/^export \{.+$/gm,'').replace(/^export /gm,'')}
    return {inject:['sessions','workspaces','uiWorkspace'],apply:mount}
  }
})
`
await writeFile(new URL('client.js',import.meta.url),client)
