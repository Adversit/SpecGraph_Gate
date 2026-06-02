import { describe, it, expect } from 'vitest'
import type { AtomicTaskNode, PhaseNode } from '@specgraph/shared'
import { runAtomicNodeGate, runParentGoalGate, verdictFromFindings } from './gates'
import { buildConsistencyReport, worstVerdict } from './report'
import { GraphEngine } from '../graph/engine'
import { createSeq, type ExecutionEvent } from '@specgraph/shared'

const meta = { reportId: 'gr1', createdAt: '2026-06-01T00:00:00Z' }

function atomic(over: Partial<AtomicTaskNode>): AtomicTaskNode {
  return {
    id: 't1', type: 'atomic_task', runId: 'r1', status: 'completed', label: 't',
    createdByEventId: 'e1', phaseId: 'p1', sourcePrompt: '做事', result: '完成',
    evidenceIds: [], gateReportIds: [], ...over,
  }
}

describe('verdictFromFindings', () => {
  it('blocker→blocked，blocking→needs_rework，risk→review_required，空→pass', () => {
    expect(verdictFromFindings([{ severity: 'blocker', finding: '', affectedNodeIds: [], blocking: true }])).toBe('blocked')
    expect(verdictFromFindings([{ severity: 'critical_gap', finding: '', affectedNodeIds: [], blocking: true }])).toBe('needs_rework')
    expect(verdictFromFindings([{ severity: 'risk', finding: '', affectedNodeIds: [], blocking: false }])).toBe('review_required')
    expect(verdictFromFindings([])).toBe('pass')
  })
})

describe('runAtomicNodeGate', () => {
  it('完成且有测试证据 → pass', () => {
    const r = runAtomicNodeGate(atomic({ acceptance: [{ id: 'a', text: 'x', evidenceIds: [] }] }), ['result', 'test_log'], meta)
    expect(r.verdict).toBe('pass')
    expect(r.findings).toHaveLength(0)
  })

  it('缺测试证据 → review_required（非阻塞）', () => {
    const r = runAtomicNodeGate(atomic({ acceptance: [{ id: 'a', text: 'x', evidenceIds: [] }] }), ['result'], meta)
    expect(r.verdict).toBe('review_required')
  })

  it('needs_rework 状态 → needs_rework（阻塞）', () => {
    const r = runAtomicNodeGate(atomic({ status: 'needs_rework' }), ['result', 'test_log'], meta)
    expect(r.verdict).toBe('needs_rework')
  })

  it('缺来源 Prompt → needs_rework', () => {
    const r = runAtomicNodeGate(atomic({ sourcePrompt: '' }), ['test_log'], meta)
    expect(r.verdict).toBe('needs_rework')
  })
})

describe('runParentGoalGate', () => {
  const phase: PhaseNode = { id: 'p1', type: 'phase', runId: 'r1', status: 'running', label: 'P', createdByEventId: 'e0', atomicTaskIds: [] }

  it('所有子节点 verified → pass', () => {
    const r = runParentGoalGate(phase, [atomic({ id: 't1', status: 'verified' }), atomic({ id: 't2', status: 'verified' })], meta)
    expect(r.verdict).toBe('pass')
  })

  it('存在 needs_rework 子节点 → needs_rework', () => {
    const r = runParentGoalGate(phase, [atomic({ id: 't1', status: 'verified' }), atomic({ id: 't2', status: 'needs_rework' })], meta)
    expect(r.verdict).toBe('needs_rework')
  })

  it('存在 blocked 子节点 → blocked', () => {
    const r = runParentGoalGate(phase, [atomic({ id: 't1', status: 'blocked' })], meta)
    expect(r.verdict).toBe('blocked')
  })

  it('废弃子节点不计入', () => {
    const r = runParentGoalGate(phase, [atomic({ id: 't1', status: 'verified' }), atomic({ id: 't2', status: 'deprecated' })], meta)
    expect(r.verdict).toBe('pass')
  })
})

describe('worstVerdict', () => {
  it('取最严重', () => {
    expect(worstVerdict(['pass', 'review_required', 'blocked', 'needs_rework'])).toBe('blocked')
    expect(worstVerdict(['pass', 'pass'])).toBe('pass')
  })
})

describe('buildConsistencyReport（端到端）', () => {
  it('一段执行 → 报告聚合出整体结论与缺测试节点', () => {
    const engine = new GraphEngine({ projectId: 'p', runId: 'r1', graphId: 'g', rootIntentId: 'root', rootSummary: '', generatedAt: meta.createdAt })
    const seq = createSeq(0)
    const evs: Array<Omit<ExecutionEvent, 'eventId' | 'runId' | 'ts'>> = [
      { type: 'phase_started', phaseId: 'p1', title: '开发' },
      { type: 'subagent_started', taskId: 't1', phaseId: 'p1', prompt: '写后端' },
      { type: 'subagent_finished', taskId: 't1', result: '完成', ok: true },
    ]
    for (const e of evs) engine.apply({ ...e, eventId: `e${seq()}`, runId: 'r1', ts: meta.createdAt } as ExecutionEvent)

    const id = createSeq(0)
    const report = buildConsistencyReport(engine.getSnapshot(), {
      evidenceKinds: (nid) => engine.getEvidenceFor(nid).map((x) => x.kind),
      nextId: () => `gr${id()}`,
      now: () => meta.createdAt,
    })

    expect(report.atomicReports).toHaveLength(1)
    expect(report.parentReports).toHaveLength(1)
    // t1 完成但无测试证据 → review_required；整体至少 review_required
    expect(report.missingTestNodeIds).toContain('t1')
    expect(['review_required', 'needs_rework', 'blocked']).toContain(report.overall)
  })
})
