import { test, expect, mock } from 'claude-code/testing'

const band = {
  plugin: 'safecode-progress', component: 'AbovePrompt', surface: 'desktop',
  props: { hasSurvey: false, isCollapsed: false, isWorking: true,
    maxRows: 15, bodyColumns: 74, scroll: { offset: 0, bodyRows: 15 } }
} as const

const turn = { turnId: 'turn-synthetic', text: 'fixture' }
const step = { turnId: turn.turnId, index: 0, model: 'safecode-cloudcli-context-1m/opus', messageCount: 1 }
const result = { turnId: turn.turnId, index: 0, answer: 'ok', toolUses: [], stopReason: 'end_turn', usage: null }
const finish = { turnId: turn.turnId, durationMs: 121000, answer: 'ok', isAborted: false, reason: 'answer' } as const

test('Desktop • events render while the upstream reply is still open', async ($, on) => {
  const clock = mock.clock(on, { now: 1000 })
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('turn.step', async function* () {
    yield {kind: 'text', index: 0, text: '\n\n> **SafeCode** · 已接收任务\n\n'}
    yield {kind: 'thinking', index: 1, text: '\n\n[SafeCode] \x60Bash\x60 · echo DO_NOT_DISPLAY\n\n'}
    yield {kind: 'text', index: 2, text: 'ok'}
    return result
  })
  await $.turn.start(turn)
  const stream = $.turn.step(step)
  await stream.next()
  await stream.next()
  const ui = await $.ui.mount(band)
  expect(JSON.stringify(await ui.drawn())).toContain('执行命令')
  expect(JSON.stringify(await ui.drawn())).not.toContain('DO_NOT_DISPLAY')
  await ui.press({key: 'toggle'})
  expect(JSON.stringify(await ui.drawn())).toContain('已接收任务')
  await clock.advance(120000)
  expect(JSON.stringify(await ui.drawn())).toContain('02:00')
  const next = await stream.next()
  expect(next.value.text).toBe('ok')
  const end = await stream.next()
  expect(end.done).toBe(true)
  expect(end.value.answer).toBe('ok')
  await $.turn.complete(finish)
  expect(JSON.stringify(await ui.drawn())).toContain('本轮已结束')
  expect(JSON.stringify(await ui.drawn())).not.toContain('已接收任务')
})

test('Desktop • a failed command followed by another task stays in the details', async ($,on) => {
  const clock = mock.clock(on)
  on('turn.start', (_, e)=>({turnId:e.turnId}))
  on('turn.complete', (_, e)=>({text:e.answer}))
  on('turn.step', async function* () {
    yield {kind:'text',index:0,text:'\n\n> **SafeCode** · \x60Bash\x60 失败\n'}
    yield {kind:'thinking',index:1,text:'[SafeCode] 任务清单\n  ☑ first\n  ☐ other\n\n'}
    for(let i=0;i<7;i++) yield {kind:'thinking',index:2,text:'[SafeCode] \x60Read\x60 · secret\n\n'}
    return result
  })
  await $.turn.start(turn)
  for await (const chunk of $.turn.step(step)) { /* drain fixture */ }
  const ui = await $.ui.mount(band)
  const contents = async () => JSON.stringify(await ui.drawn())
  expect(await contents()).toContain('1 次异常')
  await ui.press({key:'toggle'})
  await ui.press({key:'earlier'})
  expect(await contents()).toContain('执行命令失败')
  expect(await contents()).toContain('清单 1/2')
  expect(await contents()).not.toContain('secret')
  await ui.press({key:'later'})
  expect(await contents()).not.toContain('执行命令失败')
  await clock.advance(31000)
  await ui.press({key:'toggle'})
  expect(await contents()).toContain('未收到新进度')
  expect(await $.turn.complete({...finish,reason:'aborted',isAborted:true})).toEqual({text:'ok'})
  expect(await contents()).toContain('本轮已取消')
})

test('Desktop • an activity event updates the spinner without replacing an explicit engine notice',async ($,on)=>{
  mock.clock(on)
  on('turn.start', (_, e)=>({turnId:e.turnId}))
  on('turn.step', async function* () {
    yield {kind:'thinking',index:0,text:'[SafeCode] 正在运行 \x60WebSearch\x60\n\n'}
    return result
  })
  on('ui.render',{component:'Spinner'},($,e)=>$.ui.resolve(e).Text({children:[e.props.message||e.props.word]}))
  const spinner = async (message: string|null) => {
    const ui = await $.ui.mount({plugin:band.plugin,component:'Spinner',surface:'desktop',
      props:{word:'Thinking',message,mode:'thinking',suffix:'…'}})
    return JSON.stringify(await ui.drawn())
  }
  await $.turn.start(turn)
  expect(await spinner(null)).toContain('Thinking')
  for await(const c of $.turn.step(step)) {}
  expect(await spinner(null)).toContain('搜索网页')
  expect(await spinner('Manual confirmation')).toContain('Manual confirmation')
  const ui=await $.ui.mount(band)
  await ui.press({key:'hide'})
  expect(await spinner(null)).toContain('Thinking')
})

test('Desktop • a known route shows elapsed time before the first notice, then yields to an unrelated turn', async ($,on)=>{
  const clock = mock.clock(on,{ now:100 })
  on('turn.start', (_, e)=>({turnId:e.turnId}))
  on('turn.complete', (_, e)=>({text:e.answer}))
  on('turn.step', async function* () {
    yield {kind:'text',index:0,text:'normal answer'}
    return result
  })
  await $.turn.start(turn)
  const stream=$.turn.step(step)
  expect((await stream.next()).value.text).toBe('normal answer')
  const ui=await $.ui.mount(band)
  const view=async()=>JSON.stringify(await ui.drawn())
  expect(await view()).toContain('等待网关返回进度')
  await clock.advance(45000)
  expect(await view()).toContain('00:45 尚未收到进度')
  expect(await view()).not.toContain('详情')
  await stream.next()
  await $.turn.complete(finish)
  expect(await view()).not.toContain('本轮已结束')
  await $.turn.start(turn)
  for await(const c of $.turn.step({...step,model:'other'})) {}
  expect(await view()).not.toContain('任务进度')
  await $.turn.complete(finish)
})

test('Desktop • permission and failed status are descriptive only',async ($,on)=>{
  mock.clock(on)
  on('turn.start', (_, e)=>({turnId:e.turnId}))
  on('turn.step', async function* () {
    yield {kind:'text', index:0, text:'\n\n> **SafeCode** · \x60Edit\x60 等待授权\n>\n>     private\n\n'}
    yield {kind:'thinking', index:1, text:'[SafeCode] \x60Edit\x60 已收到处理结果\n\n'}
    yield {kind:'text', index:2, text:'> **SafeCode** · \x60Edit\x60 失败\n\n'}
    return result
  })
  await $.turn.start(turn)
  const stream=$.turn.step(step)
  await stream.next()
  const ui=await $.ui.mount(band)
  const view=async()=>JSON.stringify(await ui.drawn())
  expect(await view()).toContain('修改文件 · 等待确认')
  expect(await view()).not.toContain('private')
  await stream.next()
  expect(await view()).toContain('已收到确认结果')
  await stream.next()
  expect(await view()).toContain('修改文件失败')
  expect((await stream.next()).value.answer).toBe('ok')
})
