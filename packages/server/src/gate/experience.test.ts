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

describe('buildExperience', () => {
  it('从证据提取关键文件与测试证据', () => {
    const exp = buildExperience(
      atomic(),
      [
        { evidenceId: 'e1', nodeId: 't1', kind: 'diff', payload: 'add server.ts' },
        { evidenceId: 'e2', nodeId: 't1', kind: 'diff', payload: 'modify store.ts' },
        { evidenceId: 'e3', nodeId: 't1', kind: 'test_log', payload: 'vitest\nall pass' },
      ],
      { summaryId: 'exp-1' },
    )
    expect(exp.nodeId).toBe('t1')
    expect(exp.done).toBe('后端完成')
    expect(exp.keyFiles).toEqual(['server.ts', 'store.ts'])
    expect(exp.testEvidence).toContain('vitest')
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
