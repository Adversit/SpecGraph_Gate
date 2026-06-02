import { describe, it, expect } from 'vitest'
import {
  createSeq,
  isNodeStatus,
  isEdgeType,
  isExecutionEventType,
  isAtomicTaskNode,
  isTerminalStatus,
  newGraphSnapshot,
  provenanceForSource,
  NODE_STATUSES,
  type AtomicTaskNode,
  type PhaseNode,
} from './index'

describe('createSeq', () => {
  it('从 start 之后单调递增发号', () => {
    const next = createSeq(0)
    expect(next()).toBe(1)
    expect(next()).toBe(2)
    expect(next()).toBe(3)
  })

  it('支持自定义起点', () => {
    const next = createSeq(10)
    expect(next()).toBe(11)
  })
})

describe('枚举守卫', () => {
  it('isNodeStatus 接受合法值、拒绝非法值', () => {
    expect(isNodeStatus('verified')).toBe(true)
    expect(isNodeStatus('pending')).toBe(true)
    expect(isNodeStatus('nope')).toBe(false)
    expect(isNodeStatus(42)).toBe(false)
  })

  it('NODE_STATUSES 覆盖 9 个状态', () => {
    expect(NODE_STATUSES).toHaveLength(9)
  })

  it('isEdgeType 识别合法边类型', () => {
    expect(isEdgeType('depends_on')).toBe(true)
    expect(isEdgeType('belongs_to')).toBe(true)
    expect(isEdgeType('whatever')).toBe(false)
  })

  it('isExecutionEventType 识别合法事件类型', () => {
    expect(isExecutionEventType('subagent_started')).toBe(true)
    expect(isExecutionEventType('structure_changed')).toBe(true)
    expect(isExecutionEventType('inline_check_started')).toBe(false) // 那是 Patch 类型，不是事件类型
  })
})

describe('节点守卫与状态', () => {
  const atomic: AtomicTaskNode = {
    id: 'a1', type: 'atomic_task', runId: 'r1', status: 'running', label: '任务1',
    createdByEventId: 'e1', phaseId: 'p1', sourcePrompt: '做点事', evidenceIds: [], gateReportIds: [],
  }
  const phase: PhaseNode = {
    id: 'p1', type: 'phase', runId: 'r1', status: 'running', label: '阶段1',
    createdByEventId: 'e0', atomicTaskIds: ['a1'],
  }

  it('isAtomicTaskNode 区分原子任务节点', () => {
    expect(isAtomicTaskNode(atomic)).toBe(true)
    expect(isAtomicTaskNode(phase)).toBe(false)
  })

  it('isTerminalStatus 识别终止态', () => {
    expect(isTerminalStatus('verified')).toBe(true)
    expect(isTerminalStatus('deprecated')).toBe(true)
    expect(isTerminalStatus('skipped')).toBe(true)
    expect(isTerminalStatus('running')).toBe(false)
    expect(isTerminalStatus('completed')).toBe(false)
  })
})

describe('newGraphSnapshot', () => {
  it('生成空图，graphVersion 从 0 起', () => {
    const g = newGraphSnapshot({
      projectId: 'proj', runId: 'r1', graphId: 'g1', rootIntentId: 'root', generatedAt: '2026-06-01T00:00:00Z',
    })
    expect(g.graphVersion).toBe(0)
    expect(g.nodes).toEqual([])
    expect(g.edges).toEqual([])
    expect(g.layout).toEqual({})
    expect(g.rootIntentId).toBe('root')
  })
})

describe('provenanceForSource', () => {
  it('按来源映射原始节点 provenance', () => {
    expect(provenanceForSource('claude_workflow')).toBe('workflow_phase')
    expect(provenanceForSource('glidecode_teams')).toBe('teams_task')
    expect(provenanceForSource('goal')).toBe('agent_call')
    expect(provenanceForSource('generic')).toBe('agent_call')
  })
})
