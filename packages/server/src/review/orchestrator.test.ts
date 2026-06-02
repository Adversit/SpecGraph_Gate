import { describe, it, expect } from 'vitest'
import type {
  GraphSnapshot,
  JudgePrompt,
  InlineVerdict,
  SpecGraphNode,
} from '@specgraph/shared'
import { newGraphSnapshot } from '@specgraph/shared'
import { makeJudgeProvider } from '../gate/providers'
import {
  reviewNode,
  runReview,
  planReview,
  type ReviewScope,
  type ScopeAssembler,
  type PromptRenderer,
} from './orchestrator'

// ── 测试图：root r0 → phase p1 → atomic t1, t2 ──────────────────
function fixture(): GraphSnapshot {
  const g = newGraphSnapshot({ projectId: 'pr', runId: 'r1', graphId: 'g1', rootIntentId: 'r0', generatedAt: 'T0' })
  const nodes: SpecGraphNode[] = [
    { id: 'r0', type: 'root_intent', runId: 'r1', label: '根', status: 'running', createdAt: 'T0', updatedAt: 'T0', summary: '根目标' } as SpecGraphNode,
    { id: 'p1', type: 'phase', runId: 'r1', label: '阶段', status: 'running', createdAt: 'T0', updatedAt: 'T0', atomicTaskIds: ['t1', 't2'] } as SpecGraphNode,
    { id: 't1', type: 'atomic_task', runId: 'r1', label: '任务1', status: 'completed', createdAt: 'T0', updatedAt: 'T0', phaseId: 'p1', sourcePrompt: '做1', evidenceIds: [], gateReportIds: [] } as SpecGraphNode,
    { id: 't2', type: 'atomic_task', runId: 'r1', label: '任务2', status: 'completed', createdAt: 'T0', updatedAt: 'T0', phaseId: 'p1', sourcePrompt: '做2', evidenceIds: [], gateReportIds: [] } as SpecGraphNode,
  ]
  return { ...g, nodes, edges: [{ id: 'e1', type: 'belongs_to', source: 't1', target: 'p1' }, { id: 'e2', type: 'depends_on', source: 't2', target: 't1' }] }
}

// 注入桩：scope 只含目标节点本身；render 输出固定 prompt。
const assembleStub: ScopeAssembler = (_g, nodeId, kind): ReviewScope => ({ kind, targetNodeId: nodeId, nodeIds: [nodeId] })
const renderStub: PromptRenderer = (): JudgePrompt => ({ system: 's', user: 'u' })
const meta = { reportId: 'rep1', createdAt: 'T1' }

const inconsistent = makeJudgeProvider('bad', async () => '{"consistent": false, "severity": "blocker", "finding": "越界", "suggestion": "收"}')
const consistent = makeJudgeProvider('ok', async () => '{"consistent": true, "severity": "info", "finding": "", "suggestion": ""}')

describe('reviewNode（确定性编排：切 scope→选 provider→派发→裁决映射）', () => {
  it('provider 判不一致 → GateReport 标注该节点，affectedNodeIds 填为目标节点', async () => {
    const g = fixture()
    const rep = await reviewNode(g, 't1', 'atomic_node', { subagent: inconsistent }, assembleStub, renderStub, meta)
    expect(rep.kind).toBe('atomic_node')
    expect(rep.targetNodeIds).toEqual(['t1'])
    expect(rep.verdict).toBe('blocked')
    expect(rep.findings[0]!.affectedNodeIds).toEqual(['t1'])
  })

  it('provider 判一致 → verdict pass，无 findings', async () => {
    const rep = await reviewNode(fixture(), 't1', 'atomic_node', { subagent: consistent }, assembleStub, renderStub, meta)
    expect(rep.verdict).toBe('pass')
    expect(rep.findings).toEqual([])
  })

  it('无可用 provider → fail-open 放行（pass，不抛错）', async () => {
    const rep = await reviewNode(fixture(), 't1', 'related_node', {}, assembleStub, renderStub, meta)
    expect(rep.verdict).toBe('pass')
  })

  it('provider 抖动返回 null → fail-open 放行', async () => {
    const flaky = makeJudgeProvider('flaky', async () => {
      throw new Error('down')
    })
    const rep = await reviewNode(fixture(), 't1', 'related_node', { cli: flaky }, assembleStub, renderStub, meta)
    expect(rep.verdict).toBe('pass')
  })

  it('结论只标注，不改图（节点/边在审查前后完全不变）', async () => {
    const g = fixture()
    const before = JSON.stringify({ nodes: g.nodes, edges: g.edges, graphVersion: g.graphVersion })
    await reviewNode(g, 't1', 'atomic_node', { subagent: inconsistent }, assembleStub, renderStub, meta)
    expect(JSON.stringify({ nodes: g.nodes, edges: g.edges, graphVersion: g.graphVersion })).toBe(before)
  })
})

describe('planReview + runReview（编排读图 → 逐项审查）', () => {
  it('planReview：每个 atomic 出 atomic_node + related_node，每个 phase 出 parent_goal', () => {
    const plan = planReview(fixture())
    expect(plan).toContainEqual({ nodeId: 't1', kind: 'atomic_node' })
    expect(plan).toContainEqual({ nodeId: 't1', kind: 'related_node' })
    expect(plan).toContainEqual({ nodeId: 'p1', kind: 'parent_goal' })
    // 不审 root/evidence 等
    expect(plan.some((p) => p.nodeId === 'r0')).toBe(false)
  })

  it('runReview：按 plan 产出每项一个 GateReport，reportId 唯一', async () => {
    const g = fixture()
    const plan = [
      { nodeId: 't1', kind: 'atomic_node' as const },
      { nodeId: 'p1', kind: 'parent_goal' as const },
    ]
    let n = 0
    const reports = await runReview(g, plan, { subagent: consistent, cli: consistent }, assembleStub, renderStub, () => ({ reportId: `rep${++n}`, createdAt: 'T1' }))
    expect(reports).toHaveLength(2)
    expect(new Set(reports.map((r) => r.reportId)).size).toBe(2)
  })
})
