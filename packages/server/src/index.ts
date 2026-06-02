// 入口：启动本地 server。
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
const db = new SqliteDb(DB_PATH)
const store = new Store({ checker, providers, db })
const app = await buildServer(store)

process.on('SIGINT', () => {
  db.close()
  process.exit(0)
})

app
  .listen({ port: PORT, host: '127.0.0.1' })
  .then(() => {
    console.log(`SpecGraph Gate server → http://127.0.0.1:${PORT}`)
    console.log(`持久化：${DB_PATH}（node:sqlite）`)
    console.log(`内联一致性判官 + 事后审查：${backendLabel}`)
  })
  .catch((err) => {
    console.error(err)
    process.exit(1)
  })
