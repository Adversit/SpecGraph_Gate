import { describe, it, expect, beforeEach } from 'vitest'
import { Store, type InlineChecker } from './store'
import { buildServer } from './server'
import type { FastifyInstance } from 'fastify'

// 固定时钟，结果可复现
const fixedNow = () => '2026-06-01T00:00:00Z'

async function appWith(checker?: InlineChecker): Promise<{ app: FastifyInstance; store: Store }> {
  const store = new Store({ now: fixedNow, ...(checker ? { checker } : {}) })
  const app = await buildServer(store)
  return { app, store }
}

describe('POST /ingest → 图快照', () => {
  let app: FastifyInstance
  beforeEach(async () => {
    ;({ app } = await appWith())
  })

  it('generic 来源喂事件 → 图含节点，graphVersion 增长', async () => {
    const raw = [
      { type: 'phase_started', phaseId: 'p1', title: '开发' },
      { type: 'subagent_started', taskId: 't1', phaseId: 'p1', prompt: '写后端' },
      { type: 'subagent_finished', taskId: 't1', result: '完成', ok: true },
    ]
    const ingest = await app.inject({ method: 'POST', url: '/ingest', payload: { source: 'generic', runId: 'r1', raw } })
    expect(ingest.statusCode).toBe(200)
    expect(ingest.json().patches.length).toBeGreaterThan(0)

    const g = await app.inject({ method: 'GET', url: '/api/projects/local/graph?runId=r1' })
    const snap = g.json()
    expect(snap.nodes.map((n: { type: string }) => n.type).sort()).toContain('atomic_task')
    expect(snap.graphVersion).toBeGreaterThan(0)
    const t1 = snap.nodes.find((n: { id: string }) => n.id === 't1')
    expect(t1.status).toBe('completed')
  })

  it('未知 runId 的快照 → 404', async () => {
    const g = await app.inject({ method: 'GET', url: '/api/projects/local/graph?runId=nope' })
    expect(g.statusCode).toBe(404)
  })
})

describe('POST /hitl/check', () => {
  it('goal 来源 + 放行检查器 → allow，并建出子任务节点', async () => {
    const { app } = await appWith()
    const res = await app.inject({
      method: 'POST', url: '/hitl/check',
      payload: { source: 'goal', runId: 'r1', raw: { hook_event_name: 'PreToolUse', tool_name: 'Agent', tool_use_id: 'u1', tool_input: { task: '写后端' } } },
    })
    expect(res.json().decision).toEqual({ action: 'allow' })
    const g = await app.inject({ method: 'GET', url: '/api/projects/local/graph?runId=r1' })
    expect(g.json().nodes.some((n: { id: string }) => n.id === 'u1')).toBe(true)
  })

  it('不一致检查器 → block + reason（HITL 反馈通路）', async () => {
    const denyChecker: InlineChecker = {
      async check() {
        return { consistent: false, findings: [{ severity: 'risk', finding: '范围越界', affectedNodeIds: [], blocking: true }], suggestion: '收敛到目标范围' }
      },
    }
    const { app } = await appWith(denyChecker)
    const res = await app.inject({
      method: 'POST', url: '/hitl/check',
      payload: { source: 'goal', runId: 'r1', raw: { hook_event_name: 'PreToolUse', tool_name: 'Agent', tool_use_id: 'u1', tool_input: { task: 'x' } } },
    })
    expect(res.json().decision).toEqual({ action: 'block', reason: '收敛到目标范围' })
  })

  it('不可中断来源（workflow）→ 始终 allow', async () => {
    const { app } = await appWith()
    const res = await app.inject({
      method: 'POST', url: '/hitl/check',
      payload: { source: 'claude_workflow', runId: 'r1', raw: { hook_event_name: 'PreToolUse', tool_name: 'Agent', tool_use_id: 'u1', tool_input: { task: 'x' } } },
    })
    expect(res.json().decision).toEqual({ action: 'allow' })
  })
})

describe('打断 / 运行列表 / 节点详情 / 轮询', () => {
  it('interrupt 把 run 标记为 interrupted', async () => {
    const { app } = await appWith()
    await app.inject({ method: 'POST', url: '/ingest', payload: { source: 'goal', runId: 'r1', raw: { hook_event_name: 'PreToolUse', tool_name: 'Agent', tool_use_id: 'u1', tool_input: { task: 'x' } } } })
    const res = await app.inject({ method: 'POST', url: '/api/projects/local/runs/r1/interrupt' })
    expect(res.json().patch.type).toBe('run_interrupted')
    const runs = await app.inject({ method: 'GET', url: '/api/projects/local/runs' })
    expect(runs.json().runs[0].status).toBe('interrupted')
  })

  it('节点详情含证据', async () => {
    const { app } = await appWith()
    await app.inject({ method: 'POST', url: '/ingest', payload: { source: 'generic', runId: 'r1', raw: [
      { type: 'subagent_started', taskId: 't1', prompt: 'x' },
      { type: 'subagent_finished', taskId: 't1', result: 'done', ok: true },
    ] } })
    const res = await app.inject({ method: 'GET', url: '/api/projects/local/nodes/t1?runId=r1' })
    const detail = res.json()
    expect(detail.node.id).toBe('t1')
    expect(detail.evidence.some((e: { kind: string }) => e.kind === 'result')).toBe(true)
  })

  it('轮询 after 拿增量', async () => {
    const { app } = await appWith()
    await app.inject({ method: 'POST', url: '/ingest', payload: { source: 'generic', runId: 'r1', raw: [
      { type: 'subagent_started', taskId: 't1', prompt: 'x' },
    ] } })
    const res = await app.inject({ method: 'GET', url: '/api/projects/local/events?runId=r1&after=0' })
    expect(res.json().events.length).toBeGreaterThan(0)
    expect(res.json().events.every((p: { graphVersion: number }) => p.graphVersion > 0)).toBe(true)
  })
})
