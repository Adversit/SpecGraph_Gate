#!/usr/bin/env node
// SpecGraph Gate CLI —— 轻量、零依赖。供插件 SessionStart 调用，也可独立用。
//   specgraph start   起 server（同源托管 UI），UI+API 在 http://localhost:PORT
//   specgraph open    用默认浏览器打开 UI
//   specgraph health  探测 server 是否在跑（exit 0/1）
//   specgraph init    CLI 模式：把 hooks 合并进 <项目>/.claude/settings.json（不装插件也能用）
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const PORT = Number(process.env.SPECGRAPH_PORT || 4737)
const BASE = `http://localhost:${PORT}`
const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = dirname(HERE) // cli/ 的上一级 = 仓库根（= 插件根）
const isWin = process.platform === 'win32'

async function isUp() {
  try {
    const ctrl = new AbortController()
    const t = setTimeout(() => ctrl.abort(), 1200)
    const r = await fetch(`${BASE}/health`, { signal: ctrl.signal })
    clearTimeout(t)
    return r.ok
  } catch {
    return false
  }
}

function openBrowser(url) {
  const cmd = isWin ? 'cmd' : process.platform === 'darwin' ? 'open' : 'xdg-open'
  const args = isWin ? ['/c', 'start', '', url] : [url]
  spawn(cmd, args, { stdio: 'ignore', detached: true }).unref()
}

function ensureWebBuilt() {
  if (existsSync(join(REPO, 'packages/web/dist/index.html'))) return true
  console.error('[specgraph] 前端未构建，正在 npm run build -w @specgraph/web …')
  const r = spawnSync('npm', ['run', 'build', '-w', '@specgraph/web'], { cwd: REPO, stdio: 'inherit', shell: isWin })
  return r.status === 0
}

async function start() {
  if (await isUp()) {
    console.log(`[specgraph] 已在运行 → ${BASE}`)
    return
  }
  ensureWebBuilt()
  console.log('[specgraph] 启动 server …')
  const child = spawn('npm', ['run', 'start', '-w', '@specgraph/server'], {
    cwd: REPO,
    stdio: 'ignore',
    detached: true,
    shell: isWin,
    env: process.env,
  })
  child.unref()
  // 轮询直到起来（最多 ~30s）
  for (let i = 0; i < 30; i++) {
    await new Promise((r) => setTimeout(r, 1000))
    if (await isUp()) {
      console.log(`[specgraph] SpecGraph Gate 已就绪 → ${BASE}`)
      return
    }
  }
  console.error('[specgraph] 启动超时，请手动检查（npm run start -w @specgraph/server）')
}

function initHooks() {
  const projDir = process.env.CLAUDE_PROJECT_DIR || process.cwd()
  const claudeDir = join(projDir, '.claude')
  const settingsPath = join(claudeDir, 'settings.json')
  const hookCmd = `node "${join(REPO, 'bridge/hook.mjs')}"`
  const hooks = {
    PreToolUse: [
      { matcher: 'Agent', hooks: [{ type: 'command', command: hookCmd, timeout: 45 }] },
    ],
    PostToolUse: [
      { matcher: 'Agent', hooks: [{ type: 'command', command: hookCmd, timeout: 10 }] },
    ],
    Stop: [{ hooks: [{ type: 'command', command: hookCmd, timeout: 10 }] }],
  }
  let settings = {}
  if (existsSync(settingsPath)) {
    try {
      settings = JSON.parse(readFileSync(settingsPath, 'utf8'))
    } catch {
      console.error(`[specgraph] 无法解析 ${settingsPath}，已中止（请手动合并）`)
      process.exit(1)
    }
  }
  settings.hooks = { ...(settings.hooks || {}), ...hooks }
  if (!existsSync(claudeDir)) mkdirSync(claudeDir, { recursive: true })
  writeFileSync(settingsPath, JSON.stringify(settings, null, 2))
  console.log(`[specgraph] 已写入 hooks → ${settingsPath}（新开会话后生效）`)
}

const cmd = process.argv[2]
if (cmd === 'start') await start()
else if (cmd === 'open') openBrowser(BASE)
else if (cmd === 'health') process.exit((await isUp()) ? 0 : 1)
else if (cmd === 'init') initHooks()
else {
  console.log('用法: specgraph <start|open|health|init>')
  console.log('  start  起 server（同源 UI+API，http://localhost:%d）', PORT)
  console.log('  open   浏览器打开 UI')
  console.log('  health 探活（exit 0=在跑）')
  console.log('  init   把 hooks 写进 <项目>/.claude/settings.json（CLI 模式）')
}
