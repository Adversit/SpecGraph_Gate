// Fastify 应用：观察(/ingest)、HITL(/hitl/check)、REST(快照/详情/运行/打断)、SSE。
// 对应架构 §9 API/SSE 契约。单用户本地，无鉴权。
import { readFileSync, existsSync, statSync } from 'node:fs'
import { join, normalize } from 'node:path'
import Fastify, { type FastifyInstance } from 'fastify'
import cors from '@fastify/cors'
import type { SourceKind } from '@specgraph/shared'
import { Store } from './store'

export interface IngestBody {
  source: SourceKind
  runId: string
  rootSummary?: string
  raw: unknown
}

export interface ServerOptions {
  /** 内置前端构建产物目录（packages/web/dist）。提供则同源托管 UI，免单独跑 vite。 */
  webDist?: string
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
  '.png': 'image/png', '.woff2': 'font/woff2', '.map': 'application/json',
}

export async function buildServer(store: Store, opts: ServerOptions = {}): Promise<FastifyInstance> {
  const app = Fastify({ logger: false })
  await app.register(cors, { origin: true })

  // 健康探测（SessionStart / CLI 用来判断 server 是否在跑）
  app.get('/health', async () => ({ ok: true, service: 'specgraph-gate' }))

  // 运行中一致性检查开关（前端读/写）
  app.get('/api/projects/:projectId/config', async () => store.getConfig())
  app.post<{ Body: { inlineCheckEnabled: boolean } }>('/api/projects/:projectId/config', async (req) => {
    store.setInlineCheck(!!req.body.inlineCheckEnabled)
    return store.getConfig()
  })

  // 观察通路
  app.post<{ Body: IngestBody }>('/ingest', async (req) => {
    const { source, runId, rootSummary, raw } = req.body
    const patches = store.ingest({ source, runId, rootSummary, raw })
    return { ok: true, patches }
  })

  // HITL 通路：返回给 hook 的裁决（allow / block+reason）
  app.post<{ Body: IngestBody }>('/hitl/check', async (req) => {
    const { source, runId, rootSummary, raw } = req.body
    const { decision, verdict } = await store.hitlCheck({ source, runId, rootSummary, raw })
    return { decision, verdict }
  })

  // 强制打断
  app.post<{ Params: { projectId: string; runId: string } }>(
    '/api/projects/:projectId/runs/:runId/interrupt',
    async (req, reply) => {
      const patch = store.interrupt(req.params.runId)
      if (!patch) return reply.code(404).send({ error: 'run not found' })
      return { ok: true, patch }
    },
  )

  // Run 列表（含计数概览，供历史 + 并行侧栏）
  app.get('/api/projects/:projectId/runs', async () => ({ runs: store.listRunSummaries() }))

  // 一致性报告
  app.get<{ Querystring: { runId: string } }>('/api/projects/:projectId/report', async (req, reply) => {
    const report = store.report(req.query.runId)
    if (!report) return reply.code(404).send({ error: 'run not found' })
    return report
  })

  // 事后多范围审查（atomic/related/parent，scoped 派发判官）：结论标注节点 + SSE 推回
  app.post<{ Querystring: { runId: string } }>('/api/projects/:projectId/review', async (req, reply) => {
    if (!store.snapshot(req.query.runId)) return reply.code(404).send({ error: 'run not found' })
    return { reports: await store.review(req.query.runId) }
  })

  // 保存节点布局
  app.patch<{ Body: { runId: string; positions: Record<string, { x: number; y: number }> } }>(
    '/api/projects/:projectId/graph-layout',
    async (req, reply) => {
      const ok = store.saveLayout(req.body.runId, req.body.positions)
      if (!ok) return reply.code(404).send({ error: 'run not found' })
      return { ok: true }
    },
  )

  // 图快照
  app.get<{ Querystring: { runId: string } }>('/api/projects/:projectId/graph', async (req, reply) => {
    const snap = store.snapshot(req.query.runId)
    if (!snap) return reply.code(404).send({ error: 'run not found' })
    return snap
  })

  // 节点详情
  app.get<{ Params: { nodeId: string }; Querystring: { runId: string } }>(
    '/api/projects/:projectId/nodes/:nodeId',
    async (req, reply) => {
      const detail = store.nodeDetail(req.query.runId, req.params.nodeId)
      if (!detail) return reply.code(404).send({ error: 'node not found' })
      return detail
    },
  )

  // 经验写回：验证节点（Gate 通过则 verified + 生成经验摘要）
  app.post<{ Params: { nodeId: string }; Querystring: { runId: string } }>(
    '/api/projects/:projectId/nodes/:nodeId/verify',
    async (req, reply) => {
      const res = store.verify(req.query.runId, req.params.nodeId)
      if (!res) return reply.code(404).send({ error: 'node not found' })
      return res
    },
  )

  // 轮询降级：拿 after 之后的增量
  app.get<{ Querystring: { runId: string; after?: string } }>(
    '/api/projects/:projectId/events',
    async (req) => {
      const after = Number(req.query.after ?? 0)
      return { events: store.patchesAfter(req.query.runId, after) }
    },
  )

  // SSE 实时增量
  app.get<{ Querystring: { runId: string } }>('/api/projects/:projectId/events/stream', (req, reply) => {
    const runId = req.query.runId
    reply.hijack()
    const res = reply.raw
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    })
    const snap = store.snapshot(runId)
    res.write(`event: snapshot\ndata: ${JSON.stringify(snap ?? null)}\n\n`)
    const unsub = store.subscribe(runId, (p) => res.write(`data: ${JSON.stringify(p)}\n\n`))
    req.raw.on('close', () => unsub())
  })

  // 同源托管前端构建产物（SPA fallback）：未命中 API 路由的 GET 请求 → 静态文件 / index.html
  if (opts.webDist && existsSync(opts.webDist)) {
    const dist = opts.webDist
    app.setNotFoundHandler((req, reply) => {
      if (req.method !== 'GET') return reply.code(404).send({ error: 'not found' })
      const urlPath = (req.url.split('?')[0] || '/').replace(/^\/+/, '') || 'index.html'
      let file = normalize(join(dist, urlPath))
      if (!file.startsWith(normalize(dist)) || !existsSync(file) || statSync(file).isDirectory()) {
        file = join(dist, 'index.html')
      }
      const ext = file.slice(file.lastIndexOf('.'))
      return reply.type(MIME[ext] ?? 'application/octet-stream').send(readFileSync(file))
    })
  }

  return app
}
