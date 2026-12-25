import { test } from 'node:test'
import assert from 'node:assert/strict'
import { scanner, duration, summary, timeline } from '../plugins/safecode-progress/hooks/activity.js'
import { register } from '../plugins/safecode-progress/hooks/register.js'

const detect = (lines, kind='thinking') => {
  const events = []
  const read = scanner((...a) => events.push(a))
  for (const text of lines) read.feed({kind, index: 1, text})
  read.finish()
  return events
}
const fixture = '\n\n[SafeCode] 正在运行 \x60Read\x60\n  文件: /home/test/secret\n\n' +
  '[SafeCode] \x60Bash\x60 · hidden command TOKEN\n\n[SafeCode] \x60Bash\x60 完成（耗时 3 秒）\n\n' +
  '[SafeCode] 任务清单\n  ☑ 已完成的内容\n  ◉ 处理中\n  ☐ 私密说明\n\n[SafeCode] 后台任务运行中\n'
const expected = [['start','读取文件'],['start','执行命令'],['done','执行命令已返回'],['list','清单 1/3 项完成，1 项进行中'],['busy','后台任务运行中']]

test('every split point, CRLF, multibyte text and one-character chunks', () => {
  assert.deepEqual(detect([fixture.replaceAll('\n','\r\n')]), expected)
  assert.deepEqual(detect([...fixture]), expected)
  for (let i=0; i<=fixture.length; i++)
    assert.deepEqual(detect([fixture.slice(0,i),fixture.slice(i)]),expected)
})
test('untrusted tool output, Markdown code, nested quotes and unrelated model content are ignored', () => {
  assert.deepEqual(detect(['ordinary answer\n  [SafeCode] 后台任务失败\n[SafeCode] token: dummy\n[SafeCode] 普通内容\n']), [])
  assert.deepEqual(detect(['~~~md\n> **SafeCode** · 已接收任务\n~~~\n>     > **SafeCode** · 已接收任务\n'],'text'),[])
  assert.deepEqual(detect(['[SafeCode] 已接收任务'], 'text'),[])
  assert.deepEqual(detect(['> **SafeCode** · 已接收任务'], 'thinking'),[])
})
test('fixed vocabulary only, no raw output, task name, id, path, prompt, token or link', () => {
  const secret = 'canary-42'
  const out=detect(['[SafeCode] \x60mcp__'+secret+'\x60 · /Users/'+secret+'\n  '+secret+'\n[SafeCode] 任务清单\n  ☐ '+secret+'\n\n[SafeCode] 正在再次尝试连接 '+secret])
  assert.equal(JSON.stringify(out).includes(secret),false)
  assert.equal(out.length,3)
})
test('rev125 and newer folded and visible status forms', () => {
  const result = detect(['> **SafeCode** · 已接收任务\n\n> **SafeCode** · \x60Bash\x60 失败\n>\n>     test\n\n> **SafeCode** · 命令已返回结果\n\n> **SafeCode** · 后台任务已完成\n'], 'text')
  assert.deepEqual(result.map(x=>x[0]), ['received','error','returned','done'])
  assert.deepEqual(detect(['[SafeCode] 子任务 · \x60Edit\x60 已返回\n[SafeCode] 后台任务已停止\n']), [['done','子任务 · 修改文件已返回'],['stop','后台任务已停止']])
})
test('bounded memory and stale status for long operations, no made-up success', () => {
  const a=timeline()
  for(let i=0;i<10001;i++) a.add('start','执行命令')
  assert.equal(a.count,10001)
  assert.equal(a.rows.length,60)
  a.seconds=124
  assert.equal(summary(a),'02:04 未收到新进度')
  a.add('wait','等待你的确认')
  a.seconds=199
  assert.equal(summary(a),'等待你的确认')
  a.add('error','执行命令失败')
  a.finish('aborted')
  a.add('start','伪造')
  assert.equal(a.count,10003)
  assert.equal(a.errors,1)
  assert.equal(summary(a),'本轮已取消')
  assert.equal(duration(3603000),'1:00:03')
  assert.deepEqual(detect(['x'.repeat(4e6)+'\n[SafeCode] 后台任务已完成']),[['done','后台任务已完成']])
})

function session() {
  const hooks = {}
  register((name,selector,h) => {hooks[h ? selector.component : name]= h || selector})
  let now=0
  let tick=null
  const $={clock:{now:()=>Promise.resolve(now),every:(_,f)=>{tick=f;return {cancel(){tick=null}}}},
    ui:{resolve(){return {Box:v=>v, Text:v=>v, Button:v=>v}},invalidate(){}}}
  return { hooks, $, async advance(ms){now+=ms; if(tick)await tick()}, ticking:()=>!!tick,
    title(){return hooks.Spinner($,{props:{word:'Default'}},e=>e.props.message??e.props.word)},
    draw(props={}){return hooks.AbovePrompt($,{props,surface:'desktop'},()=>null)} }
}
async function replay(s, chunks, turnId='main', agentId=undefined) {
  const id={turnId,agentId}
  await s.hooks['turn.start'](s.$,id,e=>e)
  let sent=0
  const loop=s.hooks['turn.step'](s.$,id,e=>{
    assert.equal(e,id)
    sent++
    const stream=(async function*(){yield* chunks;return {answer:'done'}})()
    stream.result=Promise.resolve({answer:'done'})
    return stream
  })
  for (const chunk of chunks) assert.equal((await loop.next()).value,chunk)
  assert.equal((await loop.next()).done,true)
  assert.equal(sent,1)
}
const bash=[{kind:'thinking',index:0,text:fixture}]
test('concurrent registrations do not share status; subagents, surveys and unmarked turns pass through',async()=>{
  const a=session(), b=session()
  await Promise.all([replay(a,bash),replay(b,[{kind:'text',index:0,text:'ok'}])])
  assert.equal(a.title(),'后台任务运行中')
  assert.equal(b.title(),'Default')
  assert.equal(b.draw(),null)
  assert.equal(a.draw({hasSurvey:true}),null)
  await replay(a,[{kind:'thinking',index:0,text:'[SafeCode] 后台任务失败'}],'other','child')
  assert.equal(a.title(),'后台任务运行中')
  await a.advance(60000)
  assert.equal(a.title(),'01:00 未收到新进度')
  await replay(a,[],'new')
  assert.equal(a.ticking(),false)
  assert.equal(a.draw(),null)
})
test('an interrupted stream is never repeated; upstream error is preserved and timer cleared on completion',async()=>{
  const s=session(),id={turnId:'x'}
  await s.hooks['turn.start'](s.$,id,e=>e)
  let calls=0
  const error=new Error('interrupted')
  const stream=s.hooks['turn.step'](s.$,id,async function*(){
    calls++
    yield bash[0]
    throw error
  })
  assert.equal((await stream.next()).value,bash[0])
  await assert.rejects(stream.next(),error)
  assert.equal(calls,1)
  await s.hooks['turn.complete'](s.$,{...id,reason:'error'},e=>e)
  assert.equal(s.ticking(),false)
  assert.match(JSON.stringify(s.draw()),/本轮异常结束/)
})
test('chunks, including local tool requests, stop metadata and engine refs keep object identity',async()=>{
  const s=session()
  const chunks=[{kind:'engine',ref:1},{kind:'tool',name:'Bash',id:'a',index:0},{kind:'input',index:0,text:'{}'},{kind:'stop',stopReason:'tool_use',usage:null}]
  await replay(s,chunks)
  assert.equal(s.draw(),null)
  const calls=[]
  register((name)=>calls.push(name))
  assert.ok(calls.every(x=>['turn.start','turn.step','turn.complete','ui.render'].includes(x)))
})

test('a subagent transcript cannot see the parent progress band', async()=>{
  const a=session()
  await replay(a,bash)
  assert.equal(a.draw({view:{agentId:'other'}}),null)
  assert.ok(a.draw({view:{isScrolledBack:false}}))
})
test('old gateway truncates long checklists; report only visible items',()=>{
  const notices=detect(['[SafeCode] 任务清单\n'+'  ☑ hidden\n'.repeat(20)+'  …\n\n'])
  assert.deepEqual(notices,[['list','已显示的清单 20/20 项完成']])
})
test('permission events do not expose arguments or grant anything',()=>{
  const result=detect(['> **SafeCode** · \x60Bash\x60 等待授权\n>\n>     ignored\n\n> **SafeCode** · \x60Bash\x60 等待已取消\n'], 'text')
  assert.deepEqual(result,[['wait','执行命令 · 等待确认'],['stop','已取消等待']])
})
