// SpecGraph Gate —— Hook Bridge（产品版，非 spike）。
// 由 Claude Code hooks 调用：观察事件转发给 server /ingest；
// PreToolUse(Agent) 走 /hitl/check 拿裁决，按 hook 协议 deny/放行。
// source 固定为 'goal'（可中断）。runId = session_id。
//
// 注册见 bridge/settings-hooks.json。纪律：stdout 只输出裁决 JSON；任何错误 fail-open。
const PORT = Number(process.env.SPECGRAPH_PORT || 4737)
const BASE = `http://127.0.0.1:${PORT}`
const SOURCE = process.env.SPECGRAPH_SOURCE || 'goal'

function readStdin() {
  return new Promise((resolve) => {
    let buf = ''
    process.stdin.setEncoding('utf8')
    process.stdin.on('data', (c) => (buf += c))
    process.stdin.on('end', () => resolve(buf))
    setTimeout(() => resolve(buf), 2000)
  })
}

async function post(path, body, ms) {
  const ctrl = new AbortController()
  const t = setTimeout(() => ctrl.abort(), ms)
  try {
    const r = await fetch(`${BASE}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    })
    return await r.json().catch(() => null)
  } catch {
    return null
  } finally {
    clearTimeout(t)
  }
}

async function main() {
  const raw = await readStdin()
  let payload = {}
  try {
    payload = JSON.parse(raw)
  } catch {
    process.exit(0)
  }
  const runId = payload.session_id || 'default'
  const isPreAgent = payload.hook_event_name === 'PreToolUse' && payload.tool_name === 'Agent'

  if (isPreAgent) {
    // HITL：拿裁决；不一致则 deny + 回传理由
    const res = await post('/hitl/check', { source: SOURCE, runId, raw: payload }, 40000)
    const decision = res?.decision
    if (decision?.action === 'block') {
      process.stdout.write(
        JSON.stringify({
          hookSpecificOutput: {
            hookEventName: 'PreToolUse',
            permissionDecision: 'deny',
            permissionDecisionReason: decision.reason || 'SpecGraph: 一致性检测未通过',
            additionalContext: decision.reason || '',
          },
        }),
      )
    }
    // 放行：不输出
  } else {
    // 观察：转发（非 Agent / 非相关事件由 server 端 adapter 归一化时忽略）
    await post('/ingest', { source: SOURCE, runId, raw: payload }, 3000)
  }
  process.exit(0)
}

main().catch(() => process.exit(0))
