// 经验写回（PRD §9.16 / 架构 §4.7）：两段式方法论——① 处理原则与方法 ② 原因分析。
// 是给执行主智能体复用的方法论，不是代码细节。MVP 走确定性提取；principle 等留待 LLM 判官补全。
import type { AtomicTaskNode, ExperienceSummary } from '@specgraph/shared'

const TODO = '(待 LLM 判官补全)'

export function buildExperience(node: AtomicTaskNode, meta: { summaryId: string }): ExperienceSummary {
  // 加了哪些约束：节点的验收标准 + 范围约束，就是「处理时附加的关键词/约束条件」。
  const addedConstraints = [...(node.acceptance?.map((a) => a.text) ?? []), ...(node.scope ?? [])]
  return {
    summaryId: meta.summaryId,
    nodeId: node.id,
    principle: TODO, // 处理这类问题的原则——方法论，留待判官补全
    addedConstraints,
    problemSource: node.sourcePrompt || node.label, // 问题来源与具体表现
    conclusion: node.result ?? node.label, // 分析后得出的结论
  }
}
