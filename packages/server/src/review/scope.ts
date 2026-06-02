// 三类 scoped 上下文装配（架构 §7.1）—— 图层一致性的护城河。
// 每类只切出该看的一小片，确定性、纯读图：单节点 / 关联（1 跳关系邻居）/ 父目标（父 + 直接子）。
import type { EdgeType, GraphSnapshot, SpecGraphNode } from '@specgraph/shared'
import { isPhaseNode } from '@specgraph/shared'
import type { ReviewScope, ScopeAssembler } from './orchestrator'

/** 「关联」只看关系边（依赖/并行/影响/冲突/时序），不含结构边 belongs_to / 证据 summarized_by。 */
const RELATION_EDGES: readonly EdgeType[] = ['depends_on', 'parallel_with', 'affects', 'conflicts_with', 'sequence_next']

export function nodeById(graph: GraphSnapshot, id: string): SpecGraphNode | undefined {
  return graph.nodes.find((n) => n.id === id)
}

/** 直接邻居：只取 1 跳关系边的另一端（去重）。不做传递闭包——这是「关联」与「父目标」的边界。 */
export function directNeighbors(graph: GraphSnapshot, nodeId: string): string[] {
  const ids = new Set<string>()
  for (const e of graph.edges) {
    if (!RELATION_EDGES.includes(e.type)) continue
    if (e.source === nodeId) ids.add(e.target)
    else if (e.target === nodeId) ids.add(e.source)
  }
  return [...ids]
}

/** 把图 + 目标节点 + 类型切成 scope。供编排（②）注入。 */
export const assembleScope: ScopeAssembler = (graph, nodeId, kind): ReviewScope => {
  if (kind === 'related_node') {
    return { kind, targetNodeId: nodeId, nodeIds: [nodeId, ...directNeighbors(graph, nodeId)] }
  }
  if (kind === 'parent_goal') {
    const phase = nodeById(graph, nodeId)
    const childIds = phase && isPhaseNode(phase) ? phase.atomicTaskIds : []
    return { kind, targetNodeId: nodeId, nodeIds: [nodeId, ...childIds] }
  }
  // atomic_node / inline_consistency：单节点
  return { kind, targetNodeId: nodeId, nodeIds: [nodeId] }
}
