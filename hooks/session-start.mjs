#!/usr/bin/env node
// SpecGraph Gate —— SessionStart hook。
// 由参数 SPECGRAPH_AUTOSTART 控制：
//   =1  → 后台起 server（同源托管 UI），并把 UI 地址作为 additionalContext 注入会话
//   其它 → 不自动起任何东西，只注入一句「如何手动启动」的提示
// 纪律：绝不阻塞会话；任何错误静默 fail-open。
import { spawn } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const PORT = Number(process.env.SPECGRAPH_PORT || 4737)
const URL = `http://localhost:${PORT}`
const ROOT = process.env.CLAUDE_PLUGIN_ROOT || dirname(dirname(fileURLToPath(import.meta.url)))
const CLI = join(ROOT, 'cli', 'specgraph.mjs')
const isWin = process.platform === 'win32'

// 读掉 stdin（SessionStart 会传 JSON），不阻塞
process.stdin.resume()
process.stdin.on('data', () => {})

let context
if (process.env.SPECGRAPH_AUTOSTART === '1') {
  try {
    spawn('node', [CLI, 'start'], { stdio: 'ignore', detached: true, shell: isWin, env: process.env }).unref()
  } catch {
    /* fail-open */
  }
  context = `SpecGraph Gate 已在后台启动，执行轨迹可视化 + 一致性审查面板：${URL} （稍等几秒待 server 就绪）。`
} else {
  context = `SpecGraph Gate 插件已就绪（默认不自动启动）。需要时运行 \`node "${CLI}" start\` 起服务，然后打开 ${URL} 查看本会话的执行图与一致性审查。`
}

process.stdout.write(
  JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: context } }),
)
process.exit(0)
