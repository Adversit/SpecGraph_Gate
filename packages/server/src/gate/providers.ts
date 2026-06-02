// JudgeProvider 实现（架构 §7.2）：把「具体怎么调模型」从 Gate 解耦。
// 三种后端只是 transport 不同（system/user → 原始文本）；解析 + fail-open 共用。
// 订阅优先：单节点→SubagentProvider，关联/父目标→ClaudeCliProvider，备选 AnthropicProvider。
import { spawn } from 'node:child_process'
import Anthropic from '@anthropic-ai/sdk'
import type { GateFinding, GateKind, JudgeProvider } from '@specgraph/shared'
import { VerdictSchema, extractJson, toInlineVerdict, buildPrompt } from './judge'
import { allowAllChecker, type CheckContext, type InlineChecker } from '../checker'

/** transport：把渲染好的 system/user 发给某后端，拿回原始文本。失败可抛错（由 provider fail-open）。 */
export type JudgeTransport = (system: string, user: string) => Promise<string>

/** 通用 provider：transport + 解析 + fail-open。三种后端共用这套解析逻辑。 */
export function makeJudgeProvider(name: string, transport: JudgeTransport): JudgeProvider {
  return {
    name,
    async judge({ system, user }) {
      let text: string
      try {
        text = await transport(system, user)
      } catch {
        return null // fail-open：后端抖动不阻塞工作流
      }
      const parsed = VerdictSchema.safeParse(extractJson(text))
      if (!parsed.success) return null // 解析失败也 fail-open
      // affectedNodeIds 留空，由审查编排按当前节点填充（provider 不认节点）
      return toInlineVerdict(parsed.data)
    },
  }
}

// ── provider 选择（订阅优先，纯函数） ──────────────────────────────
export interface ProviderSet {
  subagent?: JudgeProvider
  cli?: JudgeProvider
  api?: JudgeProvider
}

/** 按 GateKind 选 provider：单节点→subagent，关联/父目标→cli；各自缺位按订阅优先回退。 */
export function pickProvider(kind: GateKind, set: ProviderSet): JudgeProvider | undefined {
  if (kind === 'atomic_node') return set.subagent ?? set.cli ?? set.api
  // related_node / parent_goal / inline_consistency：需要更大上下文，用 cli 或 api
  return set.cli ?? set.api ?? set.subagent
}

// ── 真实 transport（订阅优先；CLI 两项需真实 Claude Code 环境 live 验证，见 M4） ──

/** AnthropicProvider：@anthropic-ai/sdk（API）。默认 claude-opus-4-8，可用 SPECGRAPH_JUDGE_MODEL 覆盖。 */
export function anthropicProvider(opts: { model?: string; apiKey?: string } = {}): JudgeProvider {
  const client = opts.apiKey ? new Anthropic({ apiKey: opts.apiKey }) : new Anthropic()
  const model = opts.model ?? process.env.SPECGRAPH_JUDGE_MODEL ?? 'claude-opus-4-8'
  const transport: JudgeTransport = async (system, user) => {
    const res = await client.messages.create({
      model,
      max_tokens: 1024,
      system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
      messages: [{ role: 'user', content: user }],
    })
    return res.content.map((b) => (b.type === 'text' ? b.text : '')).join('')
  }
  return makeJudgeProvider('anthropic', transport)
}

/** 注入点：跑一条命令（args + stdin），拿回 stdout。默认用 node:child_process。测试可替换。 */
export type CliRunner = (args: string[], input: string) => Promise<string>

const defaultRun: CliRunner = (args, input) =>
  new Promise((resolve, reject) => {
    const child = spawn('claude', args, { stdio: ['pipe', 'pipe', 'ignore'] })
    let out = ''
    child.stdout.on('data', (d) => (out += d))
    child.on('error', reject)
    child.on('close', (code) => (code === 0 ? resolve(out) : reject(new Error(`claude exit ${code}`))))
    child.stdin.end(input)
  })

/** ClaudeCliProvider：`claude -p`（订阅，可 --model 指弱模型）。关联 / 父目标审查用。 */
export function claudeCliProvider(opts: { model?: string; run?: CliRunner } = {}): JudgeProvider {
  const run = opts.run ?? defaultRun
  const args = ['-p', ...(opts.model ? ['--model', opts.model] : [])]
  const transport: JudgeTransport = (system, user) => run(args, `${system}\n\n${user}`)
  return makeJudgeProvider('claude-cli', transport)
}

/** SubagentProvider：`.claude/agents/` 原生子智能体（订阅）。单节点审查用（不需要全图）。 */
export function subagentProvider(opts: { agent?: string; run?: CliRunner } = {}): JudgeProvider {
  const run = opts.run ?? defaultRun
  const agent = opts.agent ?? 'specgraph-node-reviewer'
  const args = ['-p', '--agent', agent]
  const transport: JudgeTransport = (system, user) => run(args, `${system}\n\n${user}`)
  return makeJudgeProvider('subagent', transport)
}

// ── 内联通路适配：把 JudgeProvider 包成 InlineChecker（HITL 用） ──

/** 把一个 JudgeProvider 适配成内联 checker：用 buildPrompt 渲染 CheckContext，裁决填回 nodeId。 */
export function providerChecker(provider: JudgeProvider): InlineChecker {
  return {
    async check(ctx: CheckContext) {
      const v = await provider.judge(buildPrompt(ctx))
      if (!v || v.consistent) return { consistent: true, findings: [] } // null=fail-open
      const findings: GateFinding[] = v.findings.map((f) => ({
        ...f,
        affectedNodeIds: f.affectedNodeIds.length ? f.affectedNodeIds : ctx.nodeId ? [ctx.nodeId] : [],
      }))
      return { consistent: false, findings, ...(v.suggestion ? { suggestion: v.suggestion } : {}) }
    },
  }
}

/** 默认内联判官（订阅优先）：默认 claude -p；SPECGRAPH_JUDGE_BACKEND=anthropic|none 可切换。 */
export function makeDefaultChecker(): InlineChecker {
  const backend = process.env.SPECGRAPH_JUDGE_BACKEND
  if (backend === 'none') return allowAllChecker
  if (backend === 'anthropic' && process.env.ANTHROPIC_API_KEY) return providerChecker(anthropicProvider())
  return providerChecker(claudeCliProvider()) // 默认：订阅 claude -p，无需 API key
}
