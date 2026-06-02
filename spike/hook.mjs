// SpecGraph Gate — spike hook bridge (throwaway).
// 由 Claude Code 的 hooks 调用。读 stdin 的 hook JSON：
//   - 把原始 payload 落盘（spike/hook-raw.log），供你检查 /goal 到底吐了什么。
//   - 转发给本地 server 的 /ingest（观察通路）。
//   - 若是 PreToolUse(Agent)：向 /hitl/check 请求裁决；deny 则按 hook 协议输出 deny JSON（HITL 通路）。
//
// 关键纪律：
//   * stdout 只允许输出"裁决 JSON"，其它一律写文件/ stderr，否则会污染 hook 协议。
//   * 任何错误都 fail-open（放行），绝不弄崩用户的会话。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const PORT = Number(process.env.SPIKE_PORT || 4737)
const BASE = `http://127.0.0.1:${PORT}`
const __dirname = path.dirname(fileURLToPath(import.meta.url))
const RAW_LOG = path.join(__dirname, 'hook-raw.log')

function readStdin() {
  return new Promise((resolve) => {
    let buf = ''
    process.stdin.setEncoding('utf8')
    process.stdin.on('data', (c) => (buf += c))
    process.stdin.on('end', () => resolve(buf))
    setTimeout(() => resolve(buf), 2000) // 兜底，别卡死
  })
}

async function post(url, body, ms) {
  const ctrl = new AbortController()
  const t = setTimeout(() => ctrl.abort(), ms)
  try {
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: ctrl.signal })
    return await r.json().catch(() => ({}))
  } catch { return null } finally { clearTimeout(t) }
}

async function main() {
  const raw = await readStdin()
  let payload = {}
  try { payload = JSON.parse(raw) } catch { /* fail open */ }

  // 落盘原始 payload（你用它来核对 /goal 的真实事件形态）
  try { fs.appendFileSync(RAW_LOG, raw.trim() + '\n') } catch {}

  // 观察上报（不阻塞裁决；失败忽略）
  post(`${BASE}/ingest`, payload, 1500).catch(() => {})

  const isPreAgent = payload.hook_event_name === 'PreToolUse' && payload.tool_name === 'Agent'
  if (isPreAgent) {
    const decision = await post(`${BASE}/hitl/check`, payload, 30000)
    if (decision && decision.consistent === false) {
      // 按 PreToolUse 协议 deny，并把理由回传主智能体
      process.stdout.write(JSON.stringify({
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          permissionDecision: 'deny',
          permissionDecisionReason: decision.reason || 'SpikeGate blocked',
          additionalContext: decision.reason || ''
        }
      }))
    }
    // consistent / 无裁决：不输出 = 放行
  }
  process.exit(0) // 永远 0；deny 通过上面的 JSON 表达，错误一律放行
}

main().catch(() => process.exit(0))
