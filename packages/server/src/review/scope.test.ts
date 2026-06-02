import { describe, it, expect } from 'vitest'
import type { GraphSnapshot, SpecGraphNode } from '@specgraph/shared'
import { newGraphSnapshot } from '@specgraph/shared'
import { directNeighbors, assembleScope } from './scope'
import { renderPrompt } from './render'
import { runReview } from './orchestrator'
import { makeJudgeProvider } from '../gate/providers'

// ── 图：phase p1 → atomic t0,t1,t2,t3；t3 下挂 evidence ev1（孙）。
//   关系边：t2 depends_on t1、t2 affects t3、t1 depends_on t0（t0 相对 t2 是 2 跳）。
//   结构边：t1 belongs_to p1（不算关联）。
function fixture(): GraphSnapshot {
  const g = newGraphSnapshot({ projectId: 'pr', runId: 'r1', graphId: 'g1', rootIntentId: 'r0', generatedAt: 'T0' })
  const base = { runId: 'r1', createdAt: 'T0', updatedAt: 'T0' }
  const nodes: SpecGraphNode[] = [
    { ...base, id: 'p1', type: 'phase', label: '阶段一', status: 'running', atomicTaskIds: ['t0', 't1', 't2', 't3'] } as SpecGraphNode,
    { ...base, id: 't0', type: 'atomic_task', label: '建表', status: 'verified', phaseId: 'p1', sourcePrompt: '建用户表', acceptance: [{ id: 'a0', text: '表存在', verifyBy: [] }], evidenceIds: [], gateReportIds: [] } as SpecGraphNode,
    { ...base, id: 't1', type: 'atomic_task', label: '写后端', status: 'completed', phaseId: 'p1', sourcePrompt: '实现登录 API', evidenceIds: [], gateReportIds: [] } as SpecGraphNode,
    { ...base, id: 't2', type: 'atomic_task', label: '写前端', status: 'completed', phaseId: 'p1', sourcePrompt: '对接登录接口', evidenceIds: [], gateReportIds: [] } as SpecGraphNode,
    { ...base, id: 't3', type: 'atomic_task', label: '写文档', status: 'pending', phaseId: 'p1', sourcePrompt: '写 API 文档', evidenceIds: ['ev1'], gateReportIds: [] } as SpecGraphNode,
    { ...base, id: 'ev1', type: 'evidence', label: '测试日志', status: 'completed', kind: 'test_log', payload: 'PASS 12' } as SpecGraphNode,
  ]
  const edges = [
    { id: 'e0', type: 'belongs_to' as const, source: 't1', target: 'p1' },
    { id: 'e1', type: 'depends_on' as const, source: 't2', target: 't1' },
    { id: 'e2', type: 'affects' as const, source: 't2', target: 't3' },
    { id: 'e3', type: 'depends_on' as const, source: 't1', target: 't0' },
    { id: 'e4', type: 'summarized_by' as const, source: 't3', target: 'ev1' },
  ]
  return { ...g, nodes, edges }
}

describe('directNeighbors（只取 1 跳关系边，排除结构边）', () => {
  it('t2 的直接邻居 = t1(depends_on) + t3(affects)；不含 p1(belongs_to)、不含 t0(2 跳)', () => {
    const ns = directNeighbors(fixture(), 't2').sort()
    expect(ns).toEqual(['t1', 't3'])
  })
  it('无关系边的节点 → 空邻居', () => {
    expect(directNeighbors(fixture(), 'ev1')).toEqual([])
  })
})

describe('assembleScope（三类 scope 边界）', () => {
  const g = fixture()
  it('单节点：只含自己', () => {
    expect(assembleScope(g, 't2', 'atomic_node')).toEqual({ kind: 'atomic_node', targetNodeId: 't2', nodeIds: ['t2'] })
  })
  it('关联：自己 + 直接邻居（不含 2 跳 t0）', () => {
    const s = assembleScope(g, 't2', 'related_node')
    expect(new Set(s.nodeIds)).toEqual(new Set(['t2', 't1', 't3']))
    expect(s.nodeIds).not.toContain('t0')
  })
  it('父目标：父 + 直接子（不含孙 evidence ev1）', () => {
    const s = assembleScope(g, 'p1', 'parent_goal')
    expect(new Set(s.nodeIds)).toEqual(new Set(['p1', 't0', 't1', 't2', 't3']))
    expect(s.nodeIds).not.toContain('ev1')
  })
})

describe('renderPrompt（按 scope 类型渲染；只放 scope 内事实）', () => {
  const g = fixture()
  it('单节点：user 含来源 Prompt + 验收，不含邻居', () => {
    const { system, user } = renderPrompt(g, assembleScope(g, 't0', 'atomic_node'))
    expect(system).toContain('单节点')
    expect(user).toContain('建用户表')
    expect(user).toContain('表存在')
    expect(user).not.toContain('实现登录 API') // 邻居内容不泄入单节点
  })
  it('关联：user 含目标 + 各直接邻居的标签/接口，不含 2 跳 t0', () => {
    const { system, user } = renderPrompt(g, assembleScope(g, 't2', 'related_node'))
    expect(system).toContain('关联')
    expect(user).toContain('写前端')
    expect(user).toContain('写后端') // t1
    expect(user).toContain('写文档') // t3
    expect(user).not.toContain('建表') // t0 是 2 跳，不应出现
  })
  it('父目标：user 含父 + 各子摘要（标签+状态），不含孙证据内容', () => {
    const { system, user } = renderPrompt(g, assembleScope(g, 'p1', 'parent_goal'))
    expect(system).toContain('父目标')
    expect(user).toContain('阶段一')
    expect(user).toContain('写后端')
    expect(user).toContain('verified') // t0 状态摘要
    expect(user).not.toContain('PASS 12') // 孙证据 payload 不进父目标
  })
})

describe('集成：真实 assembleScope + renderPrompt 接 runReview', () => {
  it('phase 的 parent_goal 审查跑通，provider 收到含子摘要的 user', async () => {
    const g = fixture()
    let seenUser = ''
    const provider = makeJudgeProvider('spy', async (_s, u) => {
      seenUser = u
      return '{"consistent": true, "severity": "info", "finding": "", "suggestion": ""}'
    })
    const reports = await runReview(
      g,
      [{ nodeId: 'p1', kind: 'parent_goal' }],
      { cli: provider },
      assembleScope,
      renderPrompt,
      (it) => ({ reportId: `rep-${it.nodeId}`, createdAt: 'T1' }),
    )
    expect(reports[0]!.verdict).toBe('pass')
    expect(seenUser).toContain('写前端')
  })
})
