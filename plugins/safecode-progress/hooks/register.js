import { duration, scanner, summary, timeline } from './activity.js'

const marks = { start: '›', busy: '·', done: '✓', error: '!', stop: '–', wait: '?', list: '≡', note: '·', received: '✓', returned: '✓' }
const pageSize = 5

// All state belongs to one registration. A closed view never cancels the task.
function redraw($) {
  try { $.ui.invalidate('ui.render') } catch { /* unsupported surface */ }
}

function stop(a) {
  try { a?.timer?.cancel() } catch { /* already disposed */ }
  if (a) a.timer = null
}
function show($, a, stillCurrent) {
  if (!stillCurrent() || !a.active || a.closed) return
  a.visible = true
  if (!a.timer && a.start != null) {
    try {
      a.timer = $.clock.every(1000, async () => {
        if (!a.active || a.closed || !stillCurrent()) { stop(a); return }
        try {
          const now = await $.clock.now()
          if (!a.active || a.closed || !stillCurrent()) return
          a.seconds = Math.max(a.seconds, Math.floor((now - a.start) / 1000))
          redraw($)
        } catch { stop(a) }
      })
    } catch { /* still display discrete events */ }
  }
  redraw($)
}

export function register(on) {
  let current = null
  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) {
      stop(current)
      const a = timeline()
      current = a
      a.id = e.turnId
      try {
        a.start = await $.clock.now()
        redraw($)
      } catch { /* time is optional */ }
    }
    return next(e)
  })

  on('turn.step', async function* ($, e, next) {
    const a = current
    if (!a || e.agentId !== undefined || a.id !== e.turnId) return yield* next(e)
    // On known routes the first byte can itself take a long time. On unknown
    // model ids remain invisible until the gateway actually supplies a marker.
    if (!a.visible && /^safecode-cloudcli(?:$|[-/:])/i.test(e.model || '')) show($, a, () => current === a)
    // A single pass with no tool calls and no changes to stream chunks or results.
    let reader = scanner((kind, label) => {
      if (current !== a || a.closed) return
      a.add(kind, label)
      show($, a, () => current === a)
    })
    try {
      const stream = next(e)
      for await (const c of stream) {
        try { reader?.feed(c) } catch { reader = null }
        yield c
      }
      return await stream.result
    } finally {
      try { reader?.finish() } catch { /* never mask a stream error */ }
    }
  })

  on('turn.complete', async ($, e, next) => {
    const a = current
    if (a && e.agentId === undefined && a.id === e.turnId) {
      stop(a)
      if (Number.isFinite(e.durationMs)) a.seconds = Math.max(0, Math.floor(e.durationMs / 1000))
      a.finish(e.reason)
      redraw($)
    }
    return next(e)
  })

  on('ui.render', { component: 'Spinner' }, ($, e, next) => {
    const a = current
    if (!a?.visible || !a.active || a.closed || e.props.mode === 'responding' ||
        e.props.mode === 'tool-input' || (e.surface && !['desktop','terminal'].includes(e.surface)) ||
        e.props.mode === 'tool-use' || e.props.message) return next(e)
    return next({ ...e, props: { ...e.props, message: summary(a) } })
  })

  on('ui.render', { component: 'AbovePrompt' }, ($, e, next) => {
    const a = current
    if (!a?.visible || a.closed || e.props.hasSurvey || e.props.agentId || e.props.view?.agentId ||
        (e.surface !== 'desktop' && e.surface !== 'terminal')) return next(e)
    try {
      const { Box, Text, Button } = $.ui.resolve(e)
      const change = f => () => {
        if (current !== a) return
        f()
        redraw($)
      }
      const text = (s, props = {}) => Text({ ...props, children: [s] })
      const button = (key, label, f) => Button({ key, label, onPress: change(f) })
      const row = children => Box({ flexDirection: 'row', gap: 1, children })
      const narrow = e.props.bodyColumns < 56
      const title = (a.active ? '任务进度' : summary(a)) + '  ' + duration(a.seconds * 1000)
      const details = (narrow ? '' : a.count + ' 条动态') + (a.errors ? '  ' + a.errors + ' 次异常' : '')
      const children = [row([
        text(title, { bold: true }),
        ...(details ? [text(details, { dimColor: !a.errors })] : []),
        ...(a.count ? [button('toggle', a.expanded ? '收起' : '详情', () => { a.expanded = !a.expanded; a.page = 0 })] : []),
        button('hide', '隐藏', () => { a.closed = true; stop(a) })
      ])]
      if (a.expanded) {
        if (a.list) children.push(text(a.list, { bold: true }))
        const pages = Math.max(1, Math.ceil(a.rows.length / pageSize))
        const end = a.rows.length - a.page * pageSize
        for (const item of a.rows.slice(Math.max(0, end - pageSize), end)) {
          children.push(row([
            text(duration(item.at * 1000), { dimColor: true }),
            text((marks[item.kind] || '·') + '  ' + item.label, { bold: item.kind === 'error' })
          ]))
        }
        if (pages > 1) {
          children.push(row([
            ...(a.page + 1 < pages ? [button('earlier', '更早', () => { a.page++ })] : []),
            text((pages - a.page) + '/' + pages + (a.count > 60 ? ' · 最近 60 条' : ''), { dimColor: true }),
            ...(a.page ? [button('later', '更新', () => { a.page-- })] : [])
          ]))
        }
      } else if (a.active) children.push(text(summary(a), { dimColor: true }))
      return Box({ flexDirection: 'column', children })
    } catch { return next(e) }
  })
}
