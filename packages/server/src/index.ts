// 入口：启动本地 server。
import { Store } from './store'
import { buildServer } from './server'
import { makeAnthropicChecker } from './gate/judge'
import { SqliteDb } from './db'

const PORT = Number(process.env.SPECGRAPH_PORT || 4737)
const DB_PATH = process.env.SPECGRAPH_DB || 'specgraph.db'

// 有 ANTHROPIC_API_KEY → 真实 LLM 判官；否则放行桩（离线开发可用）。
const checker = makeAnthropicChecker()
const db = new SqliteDb(DB_PATH)
const store = new Store({ ...(checker ? { checker } : {}), db })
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
    console.log(`内联一致性判官：${checker ? 'AnthropicJudge（' + (process.env.SPECGRAPH_JUDGE_MODEL ?? 'claude-opus-4-8') + '）' : '放行桩（未设 ANTHROPIC_API_KEY）'}`)
  })
  .catch((err) => {
    console.error(err)
    process.exit(1)
  })
