import { describe, it, expect } from 'vitest'
import { goalAdapter, workflowAdapter, genericAdapter, getAdapter } from './index'

describe('goalAdapter / claude hook 归一化', () => {
  it('PreToolUse(Agent) → subagent_started，task 即 prompt', () => {
    const evs = goalAdapter.normalize({
      hook_event_name: 'PreToolUse', tool_name: 'Agent', tool_use_id: 'u1',
      tool_input: { task: '写后端', agent_type: 'backend' },
    })
    expect(evs).toEqual([{ type: 'subagent_started', taskId: 'u1', prompt: '写后端', agentName: 'backend' }])
  })

  it('PostToolUse(Agent) → subagent_finished，与 Pre 共享 taskId', () => {
    const evs = goalAdapter.normalize({
      hook_event_name: 'PostToolUse', tool_name: 'Agent', tool_use_id: 'u1', tool_output: '完成',
    })
    expect(evs).toEqual([{ type: 'subagent_finished', taskId: 'u1', result: '完成', ok: true }])
  })

  it('缺 tool_use_id 时按 agent_type+task 稳定哈希，Pre/Post 一致', () => {
    const input = { tool_input: { task: '同一任务', agent_type: 'x' } }
    const pre = goalAdapter.normalize({ hook_event_name: 'PreToolUse', tool_name: 'Agent', ...input })
    const post = goalAdapter.normalize({ hook_event_name: 'PostToolUse', tool_name: 'Agent', tool_output: 'ok', ...input })
    expect((pre[0] as { taskId: string }).taskId).toBe((post[0] as { taskId: string }).taskId)
  })

  it('非 Agent 工具事件被忽略', () => {
    expect(goalAdapter.normalize({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: {} })).toEqual([])
  })

  it('toHitlDecision：一致放行 / 不一致阻塞带理由', () => {
    expect(goalAdapter.toHitlDecision!({ consistent: true, findings: [] })).toEqual({ action: 'allow' })
    expect(goalAdapter.toHitlDecision!({ consistent: false, findings: [], suggestion: '范围越界' }))
      .toEqual({ action: 'block', reason: '范围越界' })
  })
})

describe('runMode / supportsHitl', () => {
  it('goal 可中断、支持 HITL；workflow 不可中断、不支持', () => {
    expect(goalAdapter.runMode).toBe('interruptible')
    expect(goalAdapter.supportsHitl).toBe(true)
    expect(workflowAdapter.runMode).toBe('non_interruptible')
    expect(workflowAdapter.supportsHitl).toBe(false)
  })
})

describe('genericAdapter 直通 EventCore', () => {
  it('过滤掉非法 type', () => {
    const evs = genericAdapter.normalize([
      { type: 'phase_started', phaseId: 'p1', title: 'x' },
      { type: 'garbage' },
    ])
    expect(evs).toHaveLength(1)
    expect(evs[0]!.type).toBe('phase_started')
  })
})

describe('getAdapter', () => {
  it('按 kind 取，未知回退 generic', () => {
    expect(getAdapter('goal').kind).toBe('goal')
    expect(getAdapter('whatever' as never).kind).toBe('generic')
  })
})
