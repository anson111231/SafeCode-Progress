// No transcript storage. Only a fixed vocabulary may cross into UI state.
// Old gateways deduplicate tool notifications, so counts are always *events*.
const toolLabels = new Map([
  ['Bash', '执行命令'], ['PowerShell', '运行脚本'], ['Read', '读取文件'],
  ['Write', '写入文件'], ['Edit', '修改文件'], ['MultiEdit', '批量修改文件'],
  ['NotebookEdit', '编辑笔记本'], ['Grep', '搜索内容'], ['Glob', '查找文件'],
  ['WebFetch', '读取网页'], ['WebSearch', '搜索网页'], ['ToolSearch', '查找可用工具'],
  ['TodoWrite', '更新清单'], ['TaskCreate', '创建任务'], ['TaskUpdate', '更新任务'],
  ['TaskList', '读取任务清单'], ['TaskGet', '读取任务'], ['TaskOutput', '读取结果'],
  ['TaskStop', '停止任务'], ['Agent', '调用子助手'], ['Task', '调用子任务'],
  ['AskUserQuestion', '等待你回答'], ['ExitPlanMode', '等待确认计划'],
  ['EnterPlanMode', '制定计划'], ['Skill', '使用技能']
])
const fixed = new Map([
  ['已接收任务', ['received', '已接收任务']],
  ['正在执行工具操作', ['busy', '正在执行工具操作']],
  ['命令已返回结果', ['returned', '命令已返回结果']],
  ['文件修改操作已返回', ['returned', '文件修改已返回']],
  ['正在跟踪后台任务', ['busy', '正在跟踪后台任务']],
  ['后台任务运行中', ['busy', '后台任务运行中']],
  ['后台任务已完成', ['done', '后台任务已完成']],
  ['后台任务已结束', ['done', '后台任务已结束']],
  ['后台任务已停止', ['stop', '后台任务已停止']],
  ['后台任务失败', ['error', '后台任务失败']],
  ['后台任务仍在运行，后续进度会在本对话更新', ['busy', '等待后台任务']],
  ['已收到授权决定', ['done', '已收到授权决定']],
  ['已取消授权', ['stop', '已取消授权']],
  ['Claude 提出了选择题', ['wait', '等待你回答问题']],
  ['这份 MCP 表单请在 CloudCLI 填写', ['wait', '请在 CloudCLI 填写表单']],
  ['CloudCLI 的后台阶段返回了错误', ['error', '后台阶段发生错误']],
  ['后台任务管理', ['note', '可在 CloudCLI 管理后台任务']],
  ['上下文压缩摘要', ['note', '上下文已整理']],
  ['本地命令', ['note', '收到本地命令结果']],
  ['CloudCLI 调整了本轮上下文', ['busy', '正在整理上下文']],
  ['已回到你编辑的位置，正在重新执行', ['busy', '正在重新执行']],
  ['更多工具详情可在 CloudCLI 原会话查看', ['note', '后续详情请看原会话']],
  ['后续活动超出显示上限，可在 CloudCLI 查看。', ['note', '已达网关通知上限']]
])

function classify(s) {
  if (fixed.has(s)) return fixed.get(s)
  if (s === '任务清单') return ['list', '任务清单已更新']
  if (/^(?:CloudCLI )?等待(?:授权|回答|网页处理)|^请先阅读云端计划/.test(s))
    return ['wait', '等待你的确认']
  if (/SSH (?:连接超时|连接中断)，本次命令未完成$/.test(s)) return ['error', '设备连接中断']
  if (/^正在再次尝试连接 /.test(s)) return ['busy', '正在重新连接设备']
  if (/^后台任务仍在运行/.test(s)) return ['busy', '后台任务仍在运行']
  if (/^(?:工具|运行命令|子任务)仍在(?:运行|处理)/.test(s)) return ['busy', '工具仍在处理']
  const m = /^(子任务 · )?(?:正在运行 |开始执行 )?\x60([A-Za-z_][A-Za-z0-9_.:-]{0,99})\x60(.*)$/.exec(s)
  if (!m) return
  const title = (m[1] ? '子任务 · ' : '') + (toolLabels.get(m[2]) || '调用工具')
  const suffix = m[3]
  if (/^ 等待(?:授权|回答)/.test(suffix)) return ['wait', title + ' · 等待确认']
  if (/^ 已收到处理结果/.test(suffix)) return ['returned', '已收到确认结果']
  if (/^ 等待已取消/.test(suffix)) return ['stop', '已取消等待']
  if (/^ (失败|出错)/.test(suffix)) return ['error', title + '失败']
  if (/^ (已取消|已停止)/.test(suffix)) return ['stop', title + '已停止']
  if (/^ (完成|已完成|已返回|成功)/.test(suffix)) return ['done', title + '已返回']
  if (/^ (仍在|已用|运行中)/.test(suffix)) return ['busy', title + '中']
  if (suffix === '' || /^ (?:·|开始|执行中|已启动)/.test(suffix)) return ['start', title]
}

// Only accept complete, top-level gateway status lines. Indented lines can
// contain untrusted command output. Count todo marks without keeping labels.
export function scanner(emit) {
  let kind, index, line = '', skip = false, list = null, fence = ''
  const endList = () => {
    if (!list) return
    const { done, active, total } = list
    emit('list', total ? (list.partial ? '已显示的清单 ' : '清单 ') + done + '/' + total + ' 项完成' +
      (active ? '，' + active + ' 项进行中' : '') : '任务清单已更新')
    list = null
  }
  const flush = () => {
    const s = line.trimEnd()
    line = ''
    skip = false
    if (list) {
      if (s === '  …') { list.partial = true; return }
      const mark = /^  ([☑☐◉]) /.exec(s)?.[1]
      if (mark) {
        if (list.total < 20) {
          list.total++
          if (mark === '☑') list.done++
          if (mark === '◉') list.active++
        } else list.partial = true
        return
      }
      endList()
    }
    if (kind === 'text' && /^ {0,3}(?:\x60{3}|~{3})/.test(s)) {
      const c = s.trim()[0]
      if (fence === c) fence = ''
      else if (!fence) fence = c
      return
    }
    if (fence) return
    const tag = kind === 'thinking' ? '[SafeCode] ' : '> **SafeCode** · '
    if (!s.startsWith(tag)) return
    const event = classify(s.slice(tag.length))
    if (event?.[0] === 'list') list = { done: 0, active: 0, total: 0 }
    else if (event) emit(event[0], event[1])
  }
  const finish = () => {
    if (line) flush()
    endList()
    skip = false
    fence = ''
  }
  return {
    feed(c) {
      if (c.kind !== 'text' && c.kind !== 'thinking') return
      if (typeof c.text !== 'string') return
      if (index !== c.index || kind !== c.kind) {
        finish()
        index = c.index
        kind = c.kind
      }
      let start = 0
      while (start < c.text.length) {
        const next = c.text.indexOf('\n', start)
        const end = next === -1 ? c.text.length : next
        if (!skip) {
          // Max retained prefix. Discard everything after a tool description separator.
          line += c.text.slice(start, Math.min(end, start + 180 - line.length))
          const cut = line.indexOf('\x60 · ')
          if (cut >= 0) {
            line = line.slice(0, cut + 3)
            skip = true
          } else if (/^  [☑☐◉] /.test(line)) {
            line = line.slice(0, 4) + '…'
            skip = true
          } else if (line.length >= 180) skip = true
          else if (line.length && !/^(?:\[|>|~|\x60| )/.test(line)) {
            // Neither marker, fence nor todo. Drop immediately.
            line = ''
            skip = true
          }
        }
        if (next === -1) break
        flush()
        start = next + 1
      }
    },
    finish
  }
}

export function duration(ms) {
  const sec = Math.max(0, Math.floor(ms / 1000))
  const pad = n => String(n).padStart(2, '0')
  return (sec >= 3600 ? Math.floor(sec / 3600) + ':' : '') +
    pad(Math.floor(sec / 60) % 60) + ':' + pad(sec % 60)
}

export function timeline() {
  const a = {
    rows: [], count: 0, errors: 0, list: '', seconds: 0,
    active: true, visible: false, expanded: false, closed: false,
    reason: '', page: 0, last: 0
  }
  a.add = (kind, label) => {
    if (!a.active) return
    const prev = a.rows[a.rows.length - 1]
    // A gateway can emit both a milestone and a folded result for the same event.
    if (prev && a.seconds - prev.at <= 2 &&
        ((prev.label === label && kind !== 'start' && kind !== 'error') ||
          (kind === 'returned' && prev.kind === 'done' &&
            ((label === '命令已返回结果' && prev.label.includes('命令')) ||
              (label === '文件修改已返回' && /修改文件|写入文件/.test(prev.label)))))) return
    if (kind === 'list') a.list = label
    if (kind === 'error') a.errors++
    a.count++
    a.visible = true
    a.last = a.seconds
    a.rows.push({ at: a.seconds, kind, label })
    if (a.rows.length > 60) a.rows.shift()
  }
  a.finish = reason => {
    a.active = false
    a.reason = reason === 'answer' ? '本轮已结束' :
      reason === 'aborted' ? '本轮已取消' : reason === 'refusal' ? '请求未执行' : '本轮异常结束'
    if (a.count === 0 && reason === 'answer') a.visible = false
    a.expanded = false
    a.page = 0
  }
  return a
}

export function summary(a) {
  if (!a.active) return a.reason
  const last = a.rows[a.rows.length - 1]
  if (!last) return a.seconds < 30 ? '等待网关返回进度' : duration(a.seconds * 1000) + ' 尚未收到进度'
  const quiet = a.seconds - a.last
  if (quiet >= 30 && last.kind !== 'wait') return duration(quiet * 1000) + ' 未收到新进度'
  return last.label
}
