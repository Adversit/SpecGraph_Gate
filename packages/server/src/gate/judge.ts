// 判官的纯函数核心：prompt 构造（buildPrompt）+ 裁决解析/映射（VerdictSchema/extractJson/toInlineVerdict）。
// 真实模型调用在 ./providers.ts（JudgeProvider 各实现）。失败一律 fail-open（放行），绝不阻塞用户工作流。
import { z } from 'zod'
import type { InlineVerdict } from '@specgraph/shared'
import type { CheckContext } from '../checker'

/** 判官的结构化裁决（即 VerdictSchema 推断出的形状）。 */
export type JudgeVerdict = z.infer<typeof VerdictSchema>

const SYSTEM_PROMPT = [
  '你是一个 AI 编程工作流的「一致性审查员」。一个主智能体正在把复杂任务拆给多个子智能体执行。',
  '现在有一个子任务即将运行。请判断这个子任务是否与「根目标」保持一致、是否在执行轨道上。',
  '重点关注：是否偏离根目标、是否范围漂移（做了没要求的事）、是否与已有子任务重复或冲突。',
  '判定保守：只有当确实存在明显偏离/越界/冲突时才判为不一致（consistent=false）。措辞不确定时倾向一致。',
  'severity：info（提示）/ risk（值得注意）/ critical_gap（关键缺口）/ blocker（必须拦截）。',
  '一致时 finding/suggestion 可留空字符串；不一致时 finding 说明差异点，suggestion 给出建议改动。',
  '',
  '只输出一个 JSON 对象，不要任何额外文字或代码块围栏：',
  '{"consistent": boolean, "severity": "info"|"risk"|"critical_gap"|"blocker", "finding": string, "suggestion": string}',
].join('\n')

/** 构造判官的 system / user 提示（纯函数）。system 稳定可缓存，动态上下文放 user。 */
export function buildPrompt(ctx: CheckContext): { system: string; user: string } {
  const siblings = ctx.siblings.length
    ? ctx.siblings.map((s) => `- ${s.label}（${s.status}）`).join('\n')
    : '（暂无其它子任务）'
  const user = [
    `# 根目标\n${ctx.rootIntent || '（未提供）'}`,
    `# 即将运行的子任务\n${ctx.subtaskPrompt || '（空）'}`,
    `# 已有子任务\n${siblings}`,
    '请判断该子任务是否一致。',
  ].join('\n\n')
  return { system: SYSTEM_PROMPT, user }
}

/** 把判官裁决映射为 InlineVerdict（纯函数）。null（失败）→ fail-open 放行。 */
export function toInlineVerdict(v: JudgeVerdict | null, nodeId?: string): InlineVerdict {
  if (!v || v.consistent) return { consistent: true, findings: [] }
  const blocking = v.severity === 'blocker' || v.severity === 'critical_gap'
  return {
    consistent: false,
    findings: [
      {
        severity: v.severity,
        finding: v.finding || '与根目标不一致',
        affectedNodeIds: nodeId ? [nodeId] : [],
        suggestion: v.suggestion,
        blocking,
      },
    ],
    suggestion: v.suggestion || undefined,
  }
}

export const VerdictSchema = z.object({
  consistent: z.boolean(),
  severity: z.enum(['info', 'risk', 'critical_gap', 'blocker']),
  finding: z.string(),
  suggestion: z.string(),
})

/** 从模型文本里抠出第一个 JSON 对象（容忍前后多余文字 / 代码块围栏）。 */
export function extractJson(text: string): unknown {
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end < start) return null
  try {
    return JSON.parse(text.slice(start, end + 1))
  } catch {
    return null
  }
}
