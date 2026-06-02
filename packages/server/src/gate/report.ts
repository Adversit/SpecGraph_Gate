// Workflow Consistency Report —— 聚合各 Gate 结果（PRD §9.15）。
import type { GraphSnapshot, GateReport, GateVerdict, AtomicTaskNode, PhaseNode } from '@specgraph/shared'
import { runAtomicNodeGate, runParentGoalGate } from './gates'

export interface ConsistencyReport {
  runId: string
  rootIntentId: string
  overall: GateVerdict
  atomicReports: GateReport[]
  parentReports: GateReport[]
  riskyNodeIds: string[]
  missingTestNodeIds: string[]
  createdAt: string
}

const RANK: Record<GateVerdict, number> = { pass: 0, review_required: 1, needs_rework: 2, blocked: 3 }

export function worstVerdict(verdicts: GateVerdict[]): GateVerdict {
  return verdicts.reduce<GateVerdict>((acc, v) => (RANK[v] > RANK[acc] ? v : acc), 'pass')
}

export interface ReportDeps {
  evidenceKinds: (nodeId: string) => string[]
  nextId: () => string
  now: () => string
}

export function buildConsistencyReport(snapshot: GraphSnapshot, deps: ReportDeps): ConsistencyReport {
  const atomics = snapshot.nodes.filter(
    (n): n is AtomicTaskNode => n.type === 'atomic_task' && n.status !== 'deprecated',
  )
  const phases = snapshot.nodes.filter((n): n is PhaseNode => n.type === 'phase')

  const atomicReports = atomics.map((n) =>
    runAtomicNodeGate(n, deps.evidenceKinds(n.id), { reportId: deps.nextId(), createdAt: deps.now() }),
  )
  const parentReports = phases.map((p) => {
    const children = snapshot.nodes.filter((c) => c.type === 'atomic_task' && (c as AtomicTaskNode).phaseId === p.id)
    return runParentGoalGate(p, children, { reportId: deps.nextId(), createdAt: deps.now() })
  })

  const allVerdicts = [...atomicReports, ...parentReports].map((r) => r.verdict)
  const riskyNodeIds = atomicReports.filter((r) => r.verdict !== 'pass').flatMap((r) => r.targetNodeIds)
  const missingTestNodeIds = atomics.filter((n) => !deps.evidenceKinds(n.id).includes('test_log')).map((n) => n.id)

  return {
    runId: snapshot.runId,
    rootIntentId: snapshot.rootIntentId,
    overall: worstVerdict(allVerdicts),
    atomicReports,
    parentReports,
    riskyNodeIds,
    missingTestNodeIds,
    createdAt: deps.now(),
  }
}
