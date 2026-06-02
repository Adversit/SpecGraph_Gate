// 审查编排（确定性 · 非 LLM）—— 架构 §7.1 核心。
// 职责：读图 → 为每个检查切 scoped 上下文 → 选 provider 派发 → 把裁决映射成 GateReport（只标注，不改图）。
// 切片/聚合是机械活，全用代码，不占 LLM 窗口（审查侧没有「持全图的 LLM 主」）。
import type {
  GraphSnapshot,
  GateKind,
  GateReport,
  GateFinding,
  InlineVerdict,
  JudgePrompt,
} from '@specgraph/shared'
import { isAtomicTaskNode, isPhaseNode } from '@specgraph/shared'
import { pickProvider, type ProviderSet } from '../gate/providers'
import { verdictFromFindings } from '../gate/gates'

/** 一个检查的 scoped 上下文边界：覆盖了哪些节点（用于断言边界 + 标注）。具体装配见 ./scope.ts（③）。 */
export interface ReviewScope {
  kind: GateKind
  targetNodeId: string
  nodeIds: string[]
}

/** 注入点：把图 + 目标节点 + 类型 切成 scope（③ 提供三类实现）。 */
export type ScopeAssembler = (graph: GraphSnapshot, nodeId: string, kind: GateKind) => ReviewScope
/** 注入点：把 scope 渲染成判官 prompt（③ 提供三类模板）。 */
export type PromptRenderer = (graph: GraphSnapshot, scope: ReviewScope) => JudgePrompt

export interface ReviewMeta {
  reportId: string
  createdAt: string
  attempt?: number
}

export interface ReviewItem {
  nodeId: string
  kind: GateKind
}

/** 判官裁决 → findings：provider 不认节点，affectedNodeIds 空则由编排填为目标节点。 */
function stampFindings(verdict: InlineVerdict | null, targetNodeId: string): GateFinding[] {
  if (!verdict || verdict.consistent) return [] // null（无 provider / fail-open）→ 放行
  return verdict.findings.map((f) => ({
    ...f,
    affectedNodeIds: f.affectedNodeIds.length ? f.affectedNodeIds : [targetNodeId],
  }))
}

/** 审查单个节点：切 scope → 选 provider → 派发 → 裁决映射成 GateReport。纯读图，不改图。 */
export async function reviewNode(
  graph: GraphSnapshot,
  nodeId: string,
  kind: GateKind,
  providers: ProviderSet,
  assemble: ScopeAssembler,
  render: PromptRenderer,
  meta: ReviewMeta,
): Promise<GateReport> {
  const scope = assemble(graph, nodeId, kind)
  const provider = pickProvider(kind, providers)
  let verdict: InlineVerdict | null = null
  if (provider) verdict = await provider.judge(render(graph, scope))
  const findings = stampFindings(verdict, nodeId)
  return {
    reportId: meta.reportId,
    runId: graph.runId,
    kind,
    targetNodeIds: [nodeId],
    verdict: findings.length ? verdictFromFindings(findings) : 'pass',
    passed: findings.length ? [] : [kind],
    findings,
    attempt: meta.attempt ?? 1,
    createdAt: meta.createdAt,
  }
}

/** 编排读图，决定审哪些节点、用哪类 scope：atomic → 单节点 + 关联；phase → 父目标。 */
export function planReview(graph: GraphSnapshot): ReviewItem[] {
  const items: ReviewItem[] = []
  for (const n of graph.nodes) {
    if (n.status === 'deprecated') continue
    if (isAtomicTaskNode(n)) {
      items.push({ nodeId: n.id, kind: 'atomic_node' }, { nodeId: n.id, kind: 'related_node' })
    } else if (isPhaseNode(n)) {
      items.push({ nodeId: n.id, kind: 'parent_goal' })
    }
  }
  return items
}

/** 按 plan 逐项审查，聚合成 GateReport[]（每项一份，metaFactory 发 reportId）。 */
export async function runReview(
  graph: GraphSnapshot,
  plan: ReviewItem[],
  providers: ProviderSet,
  assemble: ScopeAssembler,
  render: PromptRenderer,
  metaFactory: (item: ReviewItem) => ReviewMeta,
): Promise<GateReport[]> {
  const reports: GateReport[] = []
  for (const item of plan) {
    reports.push(await reviewNode(graph, item.nodeId, item.kind, providers, assemble, render, metaFactory(item)))
  }
  return reports
}
