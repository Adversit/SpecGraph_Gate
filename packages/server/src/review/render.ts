// 三类 scoped 审查的 prompt 模板（架构 §7.1）。
// 把 scope 内的事实渲染成 JudgeProvider 能吃的 { system, user }；只放 scope 内节点，绝不泄入 scope 外内容。
import type { GraphSnapshot, JudgePrompt, SpecGraphNode, AtomicTaskNode } from '@specgraph/shared'
import { isAtomicTaskNode } from '@specgraph/shared'
import type { PromptRenderer, ReviewScope } from './orchestrator'
import { nodeById } from './scope'

const COMMON_TAIL = [
  '判定保守：只有确实存在明显偏离/越界/冲突时才判 consistent=false；不确定时倾向一致。',
  'severity：info / risk / critical_gap / blocker。一致时 finding/suggestion 留空串。',
  '只输出一个 JSON 对象，不要任何额外文字或围栏：',
  '{"consistent": boolean, "severity": "info"|"risk"|"critical_gap"|"blocker", "finding": string, "suggestion": string}',
].join('\n')

function acceptanceText(n: AtomicTaskNode): string {
  if (!n.acceptance || n.acceptance.length === 0) return '（未提供验收）'
  return n.acceptance.map((a) => `- ${a.text}`).join('\n')
}

/** 节点一行摘要（标签 + 状态 + 来源 prompt 截断）——用于邻居 / 子节点，不展开全文。 */
function summarize(n: SpecGraphNode): string {
  const prompt = isAtomicTaskNode(n) ? n.sourcePrompt : ''
  const tail = prompt ? `：${prompt.slice(0, 60)}` : ''
  return `- ${n.label}（${n.status}）${tail}`
}

/** 单节点：prompt + result + 验收（不带任何邻居）。 */
function renderSingle(graph: GraphSnapshot, scope: ReviewScope): JudgePrompt {
  const n = nodeById(graph, scope.targetNodeId)
  const system = [
    '你是子任务的「单节点审查员」。只判断这一个节点自身：来源 Prompt 与执行结果是否对齐、是否覆盖验收。',
    COMMON_TAIL,
  ].join('\n')
  if (!n || !isAtomicTaskNode(n)) return { system, user: `# 节点\n${scope.targetNodeId}（无可审内容）` }
  const user = [
    `# 来源 Prompt\n${n.sourcePrompt || '（空）'}`,
    `# 执行结果\n${n.result || '（尚无结果）'}`,
    `# 验收标准\n${acceptanceText(n)}`,
    '请判断该节点自身是否一致（prompt↔result↔验收）。',
  ].join('\n\n')
  return { system, user }
}

/** 关联：目标节点 + 直接邻居摘要（依赖/并行/影响）。判接口对不对得上、有没有冲突。 */
function renderRelated(graph: GraphSnapshot, scope: ReviewScope): JudgePrompt {
  const target = nodeById(graph, scope.targetNodeId)
  const neighbors = scope.nodeIds
    .filter((id) => id !== scope.targetNodeId)
    .map((id) => nodeById(graph, id))
    .filter((n): n is SpecGraphNode => !!n)
  const system = [
    '你是「关联审查员」。判断目标子任务与其直接邻居（依赖/并行/影响）是否接口对得上、有无重复或冲突。',
    COMMON_TAIL,
  ].join('\n')
  const targetPrompt = target && isAtomicTaskNode(target) ? target.sourcePrompt : ''
  const user = [
    `# 目标子任务\n${target?.label ?? scope.targetNodeId}${targetPrompt ? `：${targetPrompt}` : ''}`,
    `# 直接邻居\n${neighbors.length ? neighbors.map(summarize).join('\n') : '（无关联邻居）'}`,
    '请判断目标与邻居之间是否一致（接口/范围/冲突）。',
  ].join('\n\n')
  return { system, user }
}

/** 父目标：父节点 + 各直接子摘要。判子节点合起来是否撑得起父目标。 */
function renderParent(graph: GraphSnapshot, scope: ReviewScope): JudgePrompt {
  const parent = nodeById(graph, scope.targetNodeId)
  const children = scope.nodeIds
    .filter((id) => id !== scope.targetNodeId)
    .map((id) => nodeById(graph, id))
    .filter((n): n is SpecGraphNode => !!n)
  const system = [
    '你是「父目标审查员」。判断这些子任务合起来是否覆盖、支撑父目标，有无关键缺口。',
    COMMON_TAIL,
  ].join('\n')
  const user = [
    `# 父目标\n${parent?.label ?? scope.targetNodeId}`,
    `# 子任务摘要\n${children.length ? children.map(summarize).join('\n') : '（无子任务）'}`,
    '请判断子任务合起来是否撑得起父目标。',
  ].join('\n\n')
  return { system, user }
}

/** 按 scope 类型分派。供编排（②）注入。 */
export const renderPrompt: PromptRenderer = (graph, scope) => {
  if (scope.kind === 'related_node') return renderRelated(graph, scope)
  if (scope.kind === 'parent_goal') return renderParent(graph, scope)
  return renderSingle(graph, scope)
}
