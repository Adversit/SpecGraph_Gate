import { describe, it, expect } from 'vitest'
import { buildPrompt, toInlineVerdict, AnthropicJudge, type JudgeCall, type JudgeVerdict } from './judge'
import type { CheckContext } from '../checker'

const ctx: CheckContext = {
  runId: 'r1',
  nodeId: 't2',
  rootIntent: '构建一致性校验工具',
  subtaskPrompt: '顺手重写整个登录系统',
  siblings: [{ id: 't1', label: '写后端', status: 'completed' }],
  raw: {},
}

describe('buildPrompt', () => {
  it('system 含审查员设定；user 含根目标 / 子任务 / 已有子任务', () => {
    const { system, user } = buildPrompt(ctx)
    expect(system).toContain('一致性审查员')
    expect(user).toContain('构建一致性校验工具')
    expect(user).toContain('顺手重写整个登录系统')
    expect(user).toContain('写后端')
  })
})

describe('toInlineVerdict', () => {
  it('null（失败）→ fail-open 放行', () => {
    expect(toInlineVerdict(null, 't2')).toEqual({ consistent: true, findings: [] })
  })
  it('一致 → 放行', () => {
    const v: JudgeVerdict = { consistent: true, severity: 'info', finding: '', suggestion: '' }
    expect(toInlineVerdict(v, 't2').consistent).toBe(true)
  })
  it('不一致 + blocker → 阻塞 finding，带 nodeId 与 suggestion', () => {
    const v: JudgeVerdict = { consistent: false, severity: 'blocker', finding: '范围越界', suggestion: '收敛范围' }
    const out = toInlineVerdict(v, 't2')
    expect(out.consistent).toBe(false)
    expect(out.findings[0]).toMatchObject({ blocking: true, affectedNodeIds: ['t2'], finding: '范围越界' })
    expect(out.suggestion).toBe('收敛范围')
  })
  it('不一致 + risk → 非阻塞', () => {
    const v: JudgeVerdict = { consistent: false, severity: 'risk', finding: '可能偏离', suggestion: '' }
    expect(toInlineVerdict(v, 't2').findings[0]!.blocking).toBe(false)
  })
})

describe('AnthropicJudge.check（注入桩，不打网络）', () => {
  it('判官判一致 → InlineVerdict 一致', async () => {
    const call: JudgeCall = async () => ({ consistent: true, severity: 'info', finding: '', suggestion: '' })
    const v = await new AnthropicJudge(call).check(ctx)
    expect(v.consistent).toBe(true)
  })

  it('判官判不一致 → 阻塞裁决，affectedNodeIds 含当前节点', async () => {
    const call: JudgeCall = async () => ({ consistent: false, severity: 'critical_gap', finding: '越界重写登录', suggestion: '只做校验工具' })
    const v = await new AnthropicJudge(call).check(ctx)
    expect(v.consistent).toBe(false)
    expect(v.findings[0]!.affectedNodeIds).toEqual(['t2'])
  })

  it('判官抛错 → fail-open 放行', async () => {
    const call: JudgeCall = async () => {
      throw new Error('api down')
    }
    const v = await new AnthropicJudge(call).check(ctx)
    expect(v.consistent).toBe(true)
  })
})
