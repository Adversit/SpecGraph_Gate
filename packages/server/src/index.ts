// 入口：启动本地 server（同源托管前端 dist）。
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { Store } from './store'
import { buildServer } from './server'
import { makeDefaultChecker, claudeCliProvider, anthropicProvider, type ProviderSet } from './gate/providers'
import { SqliteDb } from './db'

const PORT = Number(process.env.SPECGRAPH_PORT || 4737)
const DB_PATH = process.env.SPECGRAPH_DB || 'specgraph.db'

// 默认订阅 claude -p（无需 API key）；SPECGRAPH_JUDGE_BACKEND=anthropic|none 可切换。
const backendEnv = process.env.SPECGRAPH_JUDGE_BACKEND
const checker = makeDefaultChecker()
// 事后审查的判官集合：默认三类 scope 都走 claude -p（单节点本可用 subagent，先统一订阅）。
let providers: ProviderSet = {}
let backendLabel = 'none（放行桩）'
if (backendEnv !== 'none') {
  if (backendEnv === 'anthropic' && process.env.ANTHROPIC_API_KEY) {
    const api = anthropicProvider()
    providers = { subagent: api, cli: api, api }
    backendLabel = `anthropic（${process.env.SPECGRAPH_JUDGE_MODEL ?? 'claude-opus-4-8'}）`
  } else {
    const cli = claudeCliProvider()
    providers = { subagent: cli, cli }
    backendLabel = 'claude -p（订阅）'
  }
}
// 运行中 inline 检查默认关（纯观察建图）；SPECGRAPH_INLINE=1 默认开，或前端运行时切换。
const inlineEnabled = process.env.SPECGRAPH_INLINE === '1'
const db = new SqliteDb(DB_PATH)
const store = new Store({ checker, providers, inlineEnabled, db })
const here = dirname(fileURLToPath(import.meta.url))
const webDist = join(here, '../../web/dist') // packages/web/dist（需先 npm run build -w @specgraph/web）
const app = await buildServer(store, { webDist })

process.on('SIGINT', () => {
  db.close()
  process.exit(0)
})

app
  .listen({ port: PORT, host: '127.0.0.1' })
  .then(() => {
    console.log(`SpecGraph Gate → http://localhost:${PORT}  （UI + API 同源）`)
    console.log(`持久化：${DB_PATH}（node:sqlite）`)
    console.log(`判官后端：${backendLabel}`)
    console.log(`运行中一致性检查：${inlineEnabled ? '默认开' : '默认关（纯观察，前端可开）'}`)
  })
  .catch((err) => {
    console.error(err)
    process.exit(1)
  })
