// SpecGraph Gate — spike server (throwaway).
// 零依赖，Node 18+。验证三件事：
//   1) 能否从 Claude Code hooks 实时抓到执行事件（尤其 /goal 的子智能体）。
//   2) 能否把事件实时推到一个网页上（最小"出图"）。
//   3) PreToolUse 能否被我们 deny 并把理由回传主智能体（HITL 反馈通路）。
//
// 启动： node spike/server.mjs        然后浏览器打开 http://127.0.0.1:4737
import http from 'node:http'

const PORT = Number(process.env.SPIKE_PORT || 4737)
// 当某个子智能体的 task 文本包含此 token 时，HITL 检查返回 deny（用于实测反馈通路）。
const DENY_TOKEN = process.env.SPIKE_DENY_TOKEN || 'SPIKE_DENY'

const events = []          // 观察到的全部事件
const sseClients = new Set()

function broadcast(obj) {
  const line = `data: ${JSON.stringify(obj)}\n\n`
  for (const res of sseClients) res.write(line)
}

function readBody(req) {
  return new Promise((resolve) => {
    let buf = ''
    req.on('data', (c) => (buf += c))
    req.on('end', () => {
      try { resolve(buf ? JSON.parse(buf) : {}) } catch { resolve({ _unparsed: buf }) }
    })
  })
}

const server = http.createServer(async (req, res) => {
  const { method, url } = req

  // 观察通路：hook 上报事件
  if (method === 'POST' && url === '/ingest') {
    const payload = await readBody(req)
    const ev = { seq: events.length + 1, at: new Date().toISOString(), ...payload }
    events.push(ev)
    broadcast(ev)
    console.error(`[ingest] #${ev.seq} ${ev.hook_event_name || '?'} tool=${ev.tool_name || '-'} agent=${ev.agent_id || '-'}`)
    res.writeHead(200); res.end('ok')
    return
  }

  // HITL 通路：对 PreToolUse(Agent) 做一致性裁决（spike 用规则桩，真实版调 Claude API）
  if (method === 'POST' && url === '/hitl/check') {
    const payload = await readBody(req)
    const task = payload?.tool_input?.task || ''
    const deny = typeof task === 'string' && task.includes(DENY_TOKEN)
    const decision = deny
      ? { consistent: false, reason: `SpikeGate 拦截：检测到测试标记「${DENY_TOKEN}」。这是 HITL 反馈通路验证——请说明你收到了本反馈，并去掉该标记后重试。` }
      : { consistent: true }
    const ev = { seq: events.length + 1, at: new Date().toISOString(), hook_event_name: 'HITL_CHECK', tool_name: payload?.tool_name, deny, reason: decision.reason }
    events.push(ev); broadcast(ev)
    console.error(`[hitl] #${ev.seq} deny=${deny}`)
    res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(decision))
    return
  }

  // 实时推送：SSE
  if (method === 'GET' && url === '/events') {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' })
    res.write(`data: ${JSON.stringify({ hook_event_name: 'SSE_OPEN', backlog: events.length })}\n\n`)
    for (const ev of events) res.write(`data: ${JSON.stringify(ev)}\n\n`)  // 回放积压
    sseClients.add(res)
    req.on('close', () => sseClients.delete(res))
    return
  }

  // 最小查看器
  if (method === 'GET' && (url === '/' || url.startsWith('/?'))) {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(VIEWER_HTML)
    return
  }

  res.writeHead(404); res.end('not found')
})

server.listen(PORT, '127.0.0.1', () => {
  console.error(`SpecGraph spike server → http://127.0.0.1:${PORT}  (deny token: "${DENY_TOKEN}")`)
})

const VIEWER_HTML = `<!doctype html><meta charset="utf-8"><title>SpecGraph spike</title>
<style>
 body{font:13px/1.5 ui-monospace,Consolas,monospace;margin:0;background:#0b0e14;color:#cdd6f4}
 h1{font-size:14px;padding:10px 14px;margin:0;background:#11151c;border-bottom:1px solid #222}
 #log{padding:8px 14px}
 .ev{padding:4px 8px;margin:3px 0;border-left:3px solid #444;background:#11151c;border-radius:3px;white-space:pre-wrap}
 .PreToolUse{border-color:#89b4fa}.PostToolUse{border-color:#a6e3a1}
 .SubagentStart{border-color:#f9e2af}.SubagentStop{border-color:#fab387}
 .HITL_CHECK{border-color:#f38ba8}.SessionStart,.Stop{border-color:#cba6f7}
 .deny{color:#f38ba8;font-weight:bold}.tag{color:#6c7086}
</style>
<h1>SpecGraph Gate — spike 实时事件流（PreToolUse(Agent).task = 子智能体 prompt）</h1>
<div id="log"></div>
<script>
 const log = document.getElementById('log')
 const es = new EventSource('/events')
 es.onmessage = (m) => {
   const e = JSON.parse(m.data)
   const div = document.createElement('div')
   div.className = 'ev ' + (e.hook_event_name || 'x')
   const task = e.tool_input && e.tool_input.task ? '\\n  task: ' + e.tool_input.task : ''
   const out = e.tool_output ? '\\n  result: ' + String(e.tool_output).slice(0,300) : ''
   const deny = e.deny ? '  <span class="deny">DENY → '+ (e.reason||'') +'</span>' : ''
   div.innerHTML = '<span class="tag">#'+(e.seq||'')+' '+(e.at||'').slice(11,19)+'</span> '
     + '<b>'+(e.hook_event_name||'?')+'</b> '
     + '<span class="tag">'+(e.tool_name||'')+(e.agent_id?(' agent='+e.agent_id):'')+'</span>'
     + deny
   div.appendChild(document.createTextNode(task + out))
   log.appendChild(div); window.scrollTo(0, document.body.scrollHeight)
 }
</script>`
