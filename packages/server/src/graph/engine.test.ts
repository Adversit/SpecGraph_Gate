import { describe, it, expect } from 'vitest'
import { createSeq, type ExecutionEvent, type AtomicTaskNode } from '@specgraph/shared'
import { GraphEngine } from './engine'

function makeEngine() {
  return new GraphEngine({
    projectId: 'proj', runId: 'r1', graphId: 'g1',
    rootIntentId: 'root', rootSummary: '构建一个工具', generatedAt: '2026-06-01T00:00:00Z',
    provenance: 'agent_call',
  })
}

// 帮手：给事件补 eventId / runId / ts
function feed(engine: GraphEngine, evs: Array<Omit<ExecutionEvent, 'eventId' | 'runId' | 'ts'>>) {
  const seq = createSeq(0)
  const patches = []
  for (const e of evs) {
    const full = { ...e, eventId: `e${seq()}`, runId: 'r1', ts: '2026-06-01T00:00:00Z' } as ExecutionEvent
    patches.push(...engine.apply(full))
  }
  return patches
}

describe('GraphEngine 初始快照', () => {
  it('含根目标节点，graphVersion 从 0 起', () => {
    const g = makeEngine().getSnapshot()
    expect(g.graphVersion).toBe(0)
    expect(g.nodes).toHaveLength(1)
    expect(g.nodes[0]!.type).toBe('root_intent')
  })
})

describe('provenance（红线：观察到的原始节点标来源，绝不标 derived）', () => {
  it('根/阶段/子任务都打 init 传入的来源标记，无一为 derived', () => {
    const engine = makeEngine()
    feed(engine, [
      { type: 'phase_started', phaseId: 'p1', title: '开发' },
      { type: 'subagent_started', taskId: 't1', phaseId: 'p1', prompt: '写后端' },
    ])
    const nodes = engine.getSnapshot().nodes
    expect(nodes.every((n) => n.provenance === 'agent_call')).toBe(true)
    expect(nodes.some((n) => n.provenance === 'derived')).toBe(false)
  })
})

describe('GraphEngine 归约一段 /goal 式执行', () => {
  it('阶段 + 两个子任务 → 正确的节点、边、状态、版本', () => {
    const engine = makeEngine()
    const patches = feed(engine, [
      { type: 'phase_started', phaseId: 'p1', title: '开发实现' },
      { type: 'subagent_started', taskId: 't1', phaseId: 'p1', prompt: '写后端', agentName: 'backend' },
      { type: 'subagent_started', taskId: 't2', phaseId: 'p1', prompt: '写前端', agentName: 'frontend' },
      { type: 'file_changed', taskId: 't1', path: 'server.ts', changeKind: 'add' },
      { type: 'subagent_finished', taskId: 't1', result: '后端完成', ok: true },
      { type: 'test_run', taskId: 't2', command: 'vitest', passed: false, log: '1 failed' },
      { type: 'subagent_finished', taskId: 't2', result: '前端部分完成', ok: false },
      { type: 'phase_ended', phaseId: 'p1' },
    ])

    const g = engine.getSnapshot()

    // 节点：root + phase + 2 atomic
    expect(g.nodes.map((n) => n.type).sort()).toEqual(['atomic_task', 'atomic_task', 'phase', 'root_intent'])

    // phase 归属 root
    expect(g.edges).toContainEqual(expect.objectContaining({ type: 'belongs_to', source: 'p1', target: 'root' }))
    // 两个 atomic 归属 phase
    expect(g.edges).toContainEqual(expect.objectContaining({ type: 'belongs_to', source: 't1', target: 'p1' }))
    expect(g.edges).toContainEqual(expect.objectContaining({ type: 'belongs_to', source: 't2', target: 'p1' }))

    // t1 完成、t2 因测试失败/未完成被标 needs_rework
    const t1 = g.nodes.find((n) => n.id === 't1') as AtomicTaskNode
    const t2 = g.nodes.find((n) => n.id === 't2') as AtomicTaskNode
    expect(t1.status).toBe('completed')
    expect(t1.result).toBe('后端完成')
    expect(t2.status).toBe('needs_rework')

    // 证据：t1 有 diff + result，t2 有 test_log + result
    expect(engine.getEvidenceFor('t1').map((e) => e.kind).sort()).toEqual(['diff', 'result'])
    expect(engine.getEvidenceFor('t2').map((e) => e.kind).sort()).toEqual(['result', 'test_log'])

    // phase 归属 atomicTaskIds
    const phase = g.nodes.find((n) => n.id === 'p1')
    expect(phase?.type === 'phase' && phase.atomicTaskIds).toEqual(['t1', 't2'])

    // phase_ended → phase completed
    expect(g.nodes.find((n) => n.id === 'p1')?.status).toBe('completed')

    // graphVersion 单调，且等于产出的 Patch 数
    expect(g.graphVersion).toBe(patches.length)
    const versions = patches.map((p) => p.graphVersion)
    expect(versions).toEqual([...versions].sort((a, b) => a - b))
  })

  it('structure_changed deprecate → 节点废弃但保留', () => {
    const engine = makeEngine()
    feed(engine, [
      { type: 'subagent_started', taskId: 't1', prompt: '草稿任务' },
      { type: 'structure_changed', op: 'deprecate', taskId: 't1', reason: '被拆分' },
    ])
    const t1 = engine.getNode('t1')
    expect(t1?.status).toBe('deprecated')
    expect(engine.getSnapshot().nodes.some((n) => n.id === 't1')).toBe(true) // 仍在图里
  })

  it('无 phase 的子任务归属到根', () => {
    const engine = makeEngine()
    feed(engine, [{ type: 'subagent_started', taskId: 't9', prompt: '独立任务' }])
    expect(engine.getSnapshot().edges).toContainEqual(
      expect.objectContaining({ type: 'belongs_to', source: 't9', target: 'root' }),
    )
  })
})
