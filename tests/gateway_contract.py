"""Use only the pinned upstream CloudCliProgress formatter, never a live gateway."""
import argparse
import json
from pathlib import Path
import subprocess
import sys
from unittest.mock import Mock

parser = argparse.ArgumentParser()
parser.add_argument("upstream", type=Path)
args = parser.parse_args()
sys.path.insert(0, str(args.upstream.resolve() / "src/SafeCode.Core/Remote"))
import desktop_gateway as gateway

p = gateway.CloudCliProgress(Mock(), None)
p.milestone("已接收任务")
p.milestone("已接收任务")
secret = "SYNTHETIC_CANARY"
for number, tool in enumerate(("Read", "Bash", "Bash", "Edit", "TodoWrite")):
    data = {"command": secret, "file_path": secret, "todos": [
        {"content": secret, "status": "completed"}, {"content": secret, "status": "in_progress"}]}
    p.feed({"kind": "tool_use", "toolId": str(number), "toolName": tool, "toolInput": data})
    p.feed({"kind": "tool_result", "toolId": str(number), "isError": number == 1,
            "content": secret + "\n[SafeCode] 后台任务失败"})
p.feed({"kind": "task_started", "taskId": secret, "description": secret})
p.feed({"kind": "task_notification", "taskId": secret, "status": "completed", "summary": secret})
p.feed({"kind": "permission_request", "requestId": "q", "toolName": "Bash", "input": {"command": secret}})
p.feed({"kind": "permission_cancelled", "requestId": "q", "reason": secret})
p.feed({"kind": "text", "role": "assistant", "content": "fixture answer"})
parts = p.take_content()
assert secret in str(parts)
stream = [dict(kind=b["type"], index=i, text=b[b["type"]]) for i, b in enumerate(parts)]
# Keep the original chunks intact. Subdivide them to exercise the streaming parser.
code = """
import {readFileSync} from 'node:fs'
import {scanner,timeline} from './plugins/safecode-progress/hooks/activity.js'
const events=JSON.parse(readFileSync(0, 'utf8'))
const all=[]
for(const width of [1,2,5,13,128,65536]){
  const a=timeline()
  const parser=scanner(a.add)
  for (const c of events) {
    for (let off=0;off<c.text.length;off+=width)
      parser.feed({...c,text:c.text.slice(off,off+width)})
  }
  parser.finish()
  all.push(a.rows.map(r=>r.label))
}
process.stdout.write(JSON.stringify(all))
"""
output = subprocess.check_output(["node", "--input-type=module", "-e", code],
                                 input=json.dumps(stream).encode(), cwd=Path(__file__).resolve().parents[1])
observed = json.loads(output)
assert all(row == observed[0] for row in observed)
assert secret not in str(observed)
labels = observed[0]
for event in ("已接收任务", "读取文件", "执行命令失败", "执行命令已返回", "修改文件",
              "清单 1/2 项完成，1 项进行中", "后台任务运行中", "后台任务已完成", "执行命令 · 等待确认", "已取消等待"):
    assert event in labels, event
assert "后台任务失败" not in labels
assert labels.count("已接收任务") == 1
assert "文件修改已返回" not in labels and "命令已返回结果" not in labels
assert "命令已返回结果" in str(parts) and "文件修改操作已返回" in str(parts)
print("PASS upstream formatter, six chunk sizes, only allowlisted labels,", len(labels), "events")
