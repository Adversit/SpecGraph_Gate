// 入口：启动本地 server。
import { Store } from './store'
import { buildServer } from './server'
import { makeDefaultChecker } from './gate/providers'
import { SqliteDb } from './db'

const PORT = Number(process.env.SPECGRAPH_PORT || 4737)
const DB_PATH = process.env.SPECGRAPH_DB || 'specgraph.db'

// 默认订阅 claude -p（无需 API key）；SPECGRAPH_JUDGE_BACKEND=anthropic|none 可切换。
const backend = process.env.SPECGRAPH_JUDGE_BACKEND ?? 'claude-cli（claude -p · 订阅）'
const checker = makeDefaultChecker()
const db = new SqliteDb(DB_PATH)
const store = new Store({ checker, db })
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
    console.log(`内联一致性判官：${backend}`)
  })
  .catch((err) => {
    console.error(err)
    process.exit(1)
  })
