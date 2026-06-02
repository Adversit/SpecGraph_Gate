// 经验写回（PRD §9.16）：从已验证节点 + 证据生成结构化完成摘要。
// MVP 走确定性提取；更丰富的「实现方式 / 风险 / 下游注意事项」留待 LLM 判官补全。
import type { AtomicTaskNode, ExperienceSummary } from '@specgraph/shared'
import type { StoredEvidence } from '../graph/engine'

export function buildExperience(
  node: AtomicTaskNode,
  evidence: StoredEvidence[],
  meta: { summaryId: string },
): ExperienceSummary {
  const keyFiles = evidence
    .filter((e) => e.kind === 'diff')
    .map((e) => e.payload.replace(/^(add|modify|delete)\s+/, ''))
  const testLogs = evidence.filter((e) => e.kind === 'test_log').map((e) => e.payload)

  return {
    summaryId: meta.summaryId,
    nodeId: node.id,
    done: node.result ?? node.label,
    howImplemented: '(自动摘要 · 待 LLM 判官补全)',
    keyFiles,
    ...(testLogs.length ? { testEvidence: testLogs.join('\n') } : {}),
    downstreamNotes: '',
    reusable: '',
  }
}
