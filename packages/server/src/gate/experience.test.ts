import { describe, it, expect } from 'vitest'
import type { AtomicTaskNode } from '@specgraph/shared'
import { buildExperience } from './experience'
import { Store } from '../store'
import { buildServer } from '../server'

const now = () => '2026-06-01T00:00:00Z'

function atomic(over: Partial<AtomicTaskNode> = {}): AtomicTaskNode {
  return {
    id: 't1', type: 'atomic_task', runId: 'r1', status: 'completed', label: 't',
    createdByEventId: 'e1', phaseId: 'p1', sourcePrompt: '写后端', result: '后端完成',
    evidenceIds: [], gateReportIds: [], ...over,
  }
}

describe('buildExperience（两段式方法论）', () => {
  it('① 约束取自验收/范围；② problemSource=来源 prompt，conclusion=结果', () => {
    const exp = buildExperience(
      atomic({
        acceptance: [{ id: 'a1', text: '必须带鉴权', verifyBy: [] }],
        scope: ['只改 server/'],
      }),
      { summaryId: 'exp-1' },
    )
    expect(exp.nodeId).toBe('t1')
    expect(exp.addedConstraints).toEqual(['必须带鉴权', '只改 server/'])
    expect(exp.problemSource).toBe('写后端')
    expect(exp.conclusion).toBe('后端完成')
    expect(exp.principle).toBeTruthy() // 占位待判官补全
  })
})

// 一段「有结果 + 有测试证据」的执行
function ingestPassing(store: Store, runId = 'r1') {
  store.ingest({
    source: 'generic', runId, raw: [
      { type: 'subagent_started', taskId: 't1', prompt: '写后端' },
      { type: 'test_run', taskId: 't1', command: 'vitest', passed: true, log: 'ok' },
      { type: 'subagent_finished', taskId: 't1', result: '后端完成', ok: true },
    ],
  })
}

describe('Store.verify —— 经验写回', () => {
  it('Gate 通过 → 节点 verified + 生成经验，并绑定到节点', () => {
    const store = new Store({ now })
    ingestPassing(store)
    const res = store.verify('r1', 't1')
    expect(res?.verified).toBe(true)
    expect(res?.experience?.nodeId).toBe('t1')

    const detail = store.nodeDetail('r1', 't1')!
    expect((detail.node as AtomicTaskNode).status).toBe('verified')
    expect((detail.node as AtomicTaskNode).experienceId).toBe(res?.experience?.summaryId)
    expect(detail.experience?.summaryId).toBe(res?.experience?.summaryId)
  })

  it('缺测试证据 → 不能 verified，返回不通过原因', () => {
    const store = new Store({ now })
    store.ingest({ source: 'generic', runId: 'r1', raw: [
      { type: 'subagent_started', taskId: 't1', prompt: '写后端' },
      { type: 'subagent_finished', taskId: 't1', result: '完成', ok: true },
    ] })
    const res = store.verify('r1', 't1')
    expect(res?.verified).toBe(false)
    expect(res?.report.verdict).toBe('review_required')
    expect(store.nodeDetail('r1', 't1')!.node).toMatchObject({ status: 'completed' })
  })

  it('未知节点 → undefined', () => {
    const store = new Store({ now })
    ingestPassing(store)
    expect(store.verify('r1', 'nope')).toBeUndefined()
  })
})

describe('POST /verify 端点', () => {
  it('通过则返回 verified=true + experience', async () => {
    const store = new Store({ now })
    ingestPassing(store)
    const app = await buildServer(store)
    const res = await app.inject({ method: 'POST', url: '/api/projects/local/nodes/t1/verify?runId=r1' })
    expect(res.statusCode).toBe(200)
    expect(res.json().verified).toBe(true)
    expect(res.json().experience.nodeId).toBe('t1')
  })
})
