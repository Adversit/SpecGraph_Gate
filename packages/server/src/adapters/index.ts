import {
  type SourceAdapter,
  type SourceKind,
  type EventCore,
  type InlineVerdict,
  type HookDecision,
  isExecutionEventType,
} from '@specgraph/shared'
import { normalizeClaudeHook } from './claudeHooks'

function toBlockOrAllow(v: InlineVerdict): HookDecision {
  if (v.consistent) return { action: 'allow' }
  const reason = v.suggestion || v.findings.map((f) => f.finding).join('; ') || '一致性检测未通过'
  return { action: 'block', reason }
}

/** /goal —— 可中断，支持 HITL。 */
export const goalAdapter: SourceAdapter = {
  kind: 'goal',
  runMode: 'interruptible',
  supportsHitl: true,
  normalize: normalizeClaudeHook,
  toHitlDecision: toBlockOrAllow,
}

/** Claude Code Workflow —— 不可中断，只观察。 */
export const workflowAdapter: SourceAdapter = {
  kind: 'claude_workflow',
  runMode: 'non_interruptible',
  supportsHitl: false,
  normalize: normalizeClaudeHook,
}

/** generic —— raw 本身就是 EventCore（或其数组），直通。用于测试/自定义来源。 */
export const genericAdapter: SourceAdapter = {
  kind: 'generic',
  runMode: 'non_interruptible',
  supportsHitl: false,
  normalize(raw): EventCore[] {
    const items = Array.isArray(raw) ? raw : [raw]
    return items.filter(
      (x): x is EventCore =>
        !!x && typeof x === 'object' && isExecutionEventType((x as { type?: unknown }).type),
    )
  },
}

const REGISTRY: Record<SourceKind, SourceAdapter> = {
  goal: goalAdapter,
  claude_workflow: workflowAdapter,
  glidecode_teams: { ...goalAdapter, kind: 'glidecode_teams' }, // 占位：先复用 goal 归一化，待专属适配
  generic: genericAdapter,
}

export function getAdapter(kind: SourceKind): SourceAdapter {
  return REGISTRY[kind] ?? genericAdapter
}
