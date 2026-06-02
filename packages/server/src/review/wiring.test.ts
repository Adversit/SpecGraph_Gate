import { describe, it, expect } from 'vitest'
import type { GraphPatch, GateReport } from '@specgraph/shared'
import { Store } from '../store'
import { buildServer } from '../server'
import { makeJudgeProvider } from '../gate/providers'

const now = () => '2026-06-01T00:00:00Z'

// 一段「阶段 + 两子任务（一个依赖另一个）」的执行
function ingest(store: Store, runId = 'r1') {
  store.ingest({
    source: 'generic',
    runId,
    rootSummary: '构建登录功能',
    raw: [
      { type: 'phase_started', phaseId: 'p1', title: '开发' },
      { type: 'subagent_started', taskId: 't1', phaseId: 'p1', prompt: '实现登录 API' },
      { type: 'subagent_started', taskId: 't2', phaseId: 'p1', prompt: '对接登录接口' },
      { type: 'subagent_finished', taskId: 't1', result: 'API 完成', ok: true },
      { type: 'subagent_finished', taskId: 't2', result: '前端完成', ok: true },
    ],
  })
}

const inconsistent = makeJudgeProvider('bad', async () => '{"consistent": false, "severity": "risk", "finding": "前后端接口字段不一致", "suggestion": "对齐字段名"}')
const consistent = makeJudgeProvider('ok', async () => '{"consistent": true, "severity": "info", "finding": "", "suggestion": ""}')

describe('Store.review —— 事后多范围审查接线', () => {
  it('注入判官 → 产出 GateReport 标注节点，nodeDetail 可取回', async () => {
    const store = new Store({ now, providers: { subagent: consistent, cli: inconsistent } })
    ingest(store)
    const reports = await store.review('r1')
    // planReview：2 atomic ×(atomic+related) + 1 phase parent = 5 份
    expect(reports.length).toBe(5)
    const t2reports = store.nodeDetail('r1', 't2')!.gateReports
    expect(t2reports.length).toBeGreaterThan(0)
    // related/parent 走 cli(inconsistent)，应出现不一致 finding
    expect(t2reports.some((r) => r.verdict !== 'pass')).toBe(true)
  })

  it('SSE 订阅能收到 gate_completed 增量', async () => {
    const store = new Store({ now, providers: { cli: inconsistent } })
    ingest(store)
    const got: GraphPatch[] = []
    store.subscribe('r1', (p) => got.push(p))
    await store.review('r1')
    expect(got.some((p) => p.type === 'gate_completed')).toBe(true)
  })

  it('无 provider（空集）→ 全 fail-open pass，不抛错', async () => {
    const store = new Store({ now }) // providers 默认 {}
    ingest(store)
    const reports = await store.review('r1')
    expect(reports.every((r) => r.verdict === 'pass')).toBe(true)
  })

  it('未知 run → 空数组', async () => {
    expect(await new Store({ now }).review('nope')).toEqual([])
  })
})

describe('POST /review 端点', () => {
  it('触发审查 → 返回 reports；node 详情带 gateReports', async () => {
    const store = new Store({ now, providers: { cli: inconsistent, subagent: consistent } })
    ingest(store)
    const app = await buildServer(store)
    const res = await app.inject({ method: 'POST', url: '/api/projects/local/review?runId=r1' })
    expect(res.statusCode).toBe(200)
    const reports = res.json().reports as GateReport[]
    expect(reports.length).toBe(5)

    const detail = await app.inject({ method: 'GET', url: '/api/projects/local/nodes/t2?runId=r1' })
    expect(Array.isArray(detail.json().gateReports)).toBe(true)
  })

  it('未知 run → 404', async () => {
    const app = await buildServer(new Store({ now }))
    const res = await app.inject({ method: 'POST', url: '/api/projects/local/review?runId=nope' })
    expect(res.statusCode).toBe(404)
  })
})
