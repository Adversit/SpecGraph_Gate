// Gate 引擎 —— 确定性部分（L0 Schema / L1 Signal）。
// 对应架构 §7、PRD §9「一致性 Gate」「一致性检查规则」。
// L2/L3 语义判官走可注入的 LlmJudge 接口（见 ./judge.ts），此处只做规则。
import type {
  AtomicTaskNode,
  PhaseNode,
  SpecGraphNode,
  GateFinding,
  GateReport,
  GateVerdict,
} from '@specgraph/shared'

export interface GateMeta {
  reportId: string
  createdAt: string
  attempt?: number
}

/** L0：原子节点字段完整性。 */
export function schemaFindings(n: AtomicTaskNode): GateFinding[] {
  const f: GateFinding[] = []
  if (!n.sourcePrompt) f.push({ severity: 'risk', finding: '缺少来源 Prompt', affectedNodeIds: [n.id], blocking: true })
  if (!n.acceptance || n.acceptance.length === 0)
    f.push({ severity: 'info', finding: '缺少验收标准', affectedNodeIds: [n.id], blocking: false })
  return f
}

/** L1：确定性信号（测试、证据、状态、越界）。evidenceKinds = 该节点已绑定的证据种类。 */
export function signalFindings(n: AtomicTaskNode, evidenceKinds: string[]): GateFinding[] {
  const f: GateFinding[] = []
  if (n.status === 'needs_rework')
    f.push({ severity: 'critical_gap', finding: '节点处于 needs_rework（如测试失败）', affectedNodeIds: [n.id], blocking: true })
  if (!n.result && (n.status === 'completed' || n.status === 'verified'))
    f.push({ severity: 'critical_gap', finding: '标记完成但无执行结果', affectedNodeIds: [n.id], blocking: true })
  if (!evidenceKinds.includes('test_log'))
    f.push({ severity: 'risk', finding: '缺少测试证据，不能进入 verified', affectedNodeIds: [n.id], blocking: false })
  return f
}

/** 由 findings 推导 verdict。 */
export function verdictFromFindings(findings: GateFinding[]): GateVerdict {
  if (findings.some((x) => x.blocking && x.severity === 'blocker')) return 'blocked'
  if (findings.some((x) => x.blocking)) return 'needs_rework'
  if (findings.some((x) => x.severity === 'risk' || x.severity === 'critical_gap')) return 'review_required'
  return 'pass'
}

/** Atomic Node Gate（确定性部分）。 */
export function runAtomicNodeGate(n: AtomicTaskNode, evidenceKinds: string[], meta: GateMeta): GateReport {
  const findings = [...schemaFindings(n), ...signalFindings(n, evidenceKinds)]
  return {
    reportId: meta.reportId,
    runId: n.runId,
    kind: 'atomic_node',
    targetNodeIds: [n.id],
    verdict: verdictFromFindings(findings),
    passed: findings.length === 0 ? ['schema', 'signals'] : [],
    findings,
    attempt: meta.attempt ?? 1,
    createdAt: meta.createdAt,
  }
}

/** Parent Goal Gate：子节点是否共同支撑父阶段。 */
export function runParentGoalGate(phase: PhaseNode, children: SpecGraphNode[], meta: GateMeta): GateReport {
  const findings: GateFinding[] = []
  const atomics = children.filter((c): c is AtomicTaskNode => c.type === 'atomic_task' && c.status !== 'deprecated')

  if (atomics.length === 0)
    findings.push({ severity: 'risk', finding: '父阶段下没有有效子任务', affectedNodeIds: [phase.id], blocking: false })

  const blocked = atomics.filter((c) => c.status === 'blocked')
  const rework = atomics.filter((c) => c.status === 'needs_rework')
  const unverified = atomics.filter((c) => c.status !== 'verified')

  if (blocked.length)
    findings.push({ severity: 'blocker', finding: `存在 blocked 子节点：${blocked.map((c) => c.id).join(', ')}`, affectedNodeIds: blocked.map((c) => c.id), blocking: true })
  if (rework.length)
    findings.push({ severity: 'critical_gap', finding: `存在 needs_rework 子节点：${rework.map((c) => c.id).join(', ')}`, affectedNodeIds: rework.map((c) => c.id), blocking: true })
  if (!blocked.length && !rework.length && unverified.length)
    findings.push({ severity: 'risk', finding: `仍有未 verified 子节点：${unverified.map((c) => c.id).join(', ')}`, affectedNodeIds: unverified.map((c) => c.id), blocking: false })

  return {
    reportId: meta.reportId,
    runId: phase.runId,
    kind: 'parent_goal',
    targetNodeIds: [phase.id],
    verdict: verdictFromFindings(findings),
    passed: findings.length === 0 ? ['all-children-verified'] : [],
    findings,
    attempt: meta.attempt ?? 1,
    createdAt: meta.createdAt,
  }
}
