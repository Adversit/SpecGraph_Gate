// 内联一致性检查器接口（可注入）。默认放行桩；AnthropicJudge 为 LLM 实现。
import type { InlineVerdict } from '@specgraph/shared'

export interface CheckContext {
  runId: string
  nodeId?: string
  rootIntent: string
  subtaskPrompt: string
  siblings: Array<{ id: string; label: string; status: string }>
  raw: unknown
}

export interface InlineChecker {
  check(ctx: CheckContext): Promise<InlineVerdict>
}

/** 放行桩：无 API key 或测试时使用。 */
export const allowAllChecker: InlineChecker = {
  async check() {
    return { consistent: true, findings: [] }
  },
}
