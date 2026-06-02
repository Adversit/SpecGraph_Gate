// 把 Claude Code hook payload 归一化为 EventCore[]。
// 已核实：派生子智能体的工具是 `Agent`；PreToolUse(Agent).tool_input.task = 子任务 Prompt，
// PostToolUse(Agent).tool_output = 子任务结果（架构 §6.1）。
// goal（可中断）与 claude_workflow（不可中断）共用本归一化逻辑。
import type { EventCore } from '@specgraph/shared'

export interface ClaudeHookPayload {
  hook_event_name?: string
  tool_name?: string
  tool_use_id?: string
  tool_input?: { task?: string; agent_type?: string; description?: string }
  tool_output?: unknown
  agent_id?: string
  agent_type?: string
}

export function normalizeClaudeHook(raw: unknown): EventCore[] {
  const p = raw as ClaudeHookPayload
  if (!p || typeof p !== 'object') return []

  if (p.hook_event_name === 'PreToolUse' && p.tool_name === 'Agent') {
    const prompt = p.tool_input?.task ?? p.tool_input?.description ?? ''
    return [{ type: 'subagent_started', taskId: taskIdOf(p), prompt, agentName: p.tool_input?.agent_type }]
  }
  if (p.hook_event_name === 'PostToolUse' && p.tool_name === 'Agent') {
    return [{ type: 'subagent_finished', taskId: taskIdOf(p), result: String(p.tool_output ?? ''), ok: true }]
  }
  if (p.hook_event_name === 'Stop' || p.hook_event_name === 'SessionEnd') {
    return [{ type: 'run_summary', summary: '' }]
  }
  // 注：子智能体内部的 file_changed / test_run 无法用父级 hook 关联到具体 taskId
  // （架构 §11.4），MVP 暂不从 hook 派生这两类事件，留待 spike 后处理。
  return []
}

// Pre/Post 关联同一原子任务：优先 tool_use_id（应在两端一致）；
// 缺失时按 agent_type+task 稳定哈希兜底。⚠️ tool_use_id 一致性需 spike 验证（架构 §11.5）。
function taskIdOf(p: ClaudeHookPayload): string {
  if (p.tool_use_id) return p.tool_use_id
  return 'task-' + stableHash(`${p.tool_input?.agent_type ?? ''}|${p.tool_input?.task ?? ''}`)
}

function stableHash(s: string): string {
  let h = 5381
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0
  return h.toString(36)
}
