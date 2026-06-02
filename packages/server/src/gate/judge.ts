// AnthropicJudge —— 内联一致性检测的 LLM 实现（L2 语义判官，对应架构 §7、PRD §9.20）。
// 设计：prompt 构造与裁决映射是纯函数（可单测）；真实 Anthropic 调用经接口注入（测试用桩）。
// 失败一律 fail-open（放行），绝不因判官抖动阻塞用户工作流。
import Anthropic from '@anthropic-ai/sdk'
import { z } from 'zod'
import type { InlineVerdict, Severity } from '@specgraph/shared'
import type { CheckContext, InlineChecker } from '../checker'

export interface JudgeVerdict {
  consistent: boolean
  severity: Severity
  finding: string
  suggestion: string
}

/** 注入点：给定 system / user，返回结构化裁决；失败返回 null。 */
export type JudgeCall = (system: string, user: string) => Promise<JudgeVerdict | null>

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

export class AnthropicJudge implements InlineChecker {
  constructor(private readonly call: JudgeCall) {}

  async check(ctx: CheckContext): Promise<InlineVerdict> {
    const { system, user } = buildPrompt(ctx)
    let verdict: JudgeVerdict | null = null
    try {
      verdict = await this.call(system, user)
    } catch {
      verdict = null // fail-open
    }
    return toInlineVerdict(verdict, ctx.nodeId)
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

/** 真实 Anthropic 调用。默认模型 claude-opus-4-8，可用 SPECGRAPH_JUDGE_MODEL 覆盖。 */
export function anthropicJudgeCall(opts: { model?: string; apiKey?: string } = {}): JudgeCall {
  const client = opts.apiKey ? new Anthropic({ apiKey: opts.apiKey }) : new Anthropic()
  const model = opts.model ?? process.env.SPECGRAPH_JUDGE_MODEL ?? 'claude-opus-4-8'
  return async (system, user) => {
    const res = await client.messages.create({
      model,
      max_tokens: 1024,
      // system 走 prompt 缓存（稳定前缀）
      system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
      messages: [{ role: 'user', content: user }],
    })
    const text = res.content.map((b) => (b.type === 'text' ? b.text : '')).join('')
    const parsed = VerdictSchema.safeParse(extractJson(text))
    return parsed.success ? parsed.data : null
  }
}

/** 工厂：有 ANTHROPIC_API_KEY 则返回真实判官，否则返回 undefined（调用方回退放行桩）。 */
export function makeAnthropicChecker(): InlineChecker | undefined {
  if (!process.env.ANTHROPIC_API_KEY) return undefined
  return new AnthropicJudge(anthropicJudgeCall())
}
