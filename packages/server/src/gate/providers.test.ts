import { describe, it, expect } from 'vitest'
import type { JudgePrompt } from '@specgraph/shared'
import { makeJudgeProvider, pickProvider, providerChecker, type JudgeTransport, type ProviderSet } from './providers'
import type { CheckContext } from '../checker'

const prompt: JudgePrompt = { system: '你是审查员', user: '根目标：X；子任务：Y' }

const okJson = '{"consistent": false, "severity": "blocker", "finding": "越界", "suggestion": "收敛"}'

describe('makeJudgeProvider（transport + 解析 + fail-open）', () => {
  it('transport 返回合法 JSON → InlineVerdict', async () => {
    const transport: JudgeTransport = async () => okJson
    const p = makeJudgeProvider('stub', transport)
    const v = await p.judge(prompt)
    expect(v).not.toBeNull()
    expect(v!.consistent).toBe(false)
    expect(v!.findings[0]).toMatchObject({ severity: 'blocker', finding: '越界', blocking: true })
  })

  it('一致 JSON → 放行（findings 空）', async () => {
    const transport: JudgeTransport = async () => '{"consistent": true, "severity": "info", "finding": "", "suggestion": ""}'
    const v = await makeJudgeProvider('stub', transport).judge(prompt)
    expect(v).toEqual({ consistent: true, findings: [] })
  })

  it('transport 抛错 → fail-open（null）', async () => {
    const transport: JudgeTransport = async () => {
      throw new Error('backend down')
    }
    expect(await makeJudgeProvider('stub', transport).judge(prompt)).toBeNull()
  })

  it('transport 返回垃圾文本 → 解析失败 → null', async () => {
    const transport: JudgeTransport = async () => 'sorry I cannot help'
    expect(await makeJudgeProvider('stub', transport).judge(prompt)).toBeNull()
  })

  it('容忍代码块围栏 / 前后多余文字', async () => {
    const transport: JudgeTransport = async () => '好的：\n```json\n' + okJson + '\n```\n以上。'
    const v = await makeJudgeProvider('stub', transport).judge(prompt)
    expect(v!.consistent).toBe(false)
  })

  it('transport 收到的就是编排渲染好的 system/user', async () => {
    let seen: { system: string; user: string } | null = null
    const transport: JudgeTransport = async (system, user) => {
      seen = { system, user }
      return okJson
    }
    await makeJudgeProvider('stub', transport).judge(prompt)
    expect(seen).toEqual({ system: '你是审查员', user: '根目标：X；子任务：Y' })
  })
})

describe('pickProvider（订阅优先：单节点→subagent，关联/父→cli 或 api）', () => {
  const sub = makeJudgeProvider('subagent', async () => okJson)
  const cli = makeJudgeProvider('cli', async () => okJson)
  const api = makeJudgeProvider('api', async () => okJson)
  const full: ProviderSet = { subagent: sub, cli, api }

  it('单节点（atomic_node）优先 subagent', () => {
    expect(pickProvider('atomic_node', full)).toBe(sub)
  })
  it('关联（related_node）优先 cli', () => {
    expect(pickProvider('related_node', full)).toBe(cli)
  })
  it('父目标（parent_goal）优先 cli', () => {
    expect(pickProvider('parent_goal', full)).toBe(cli)
  })
  it('单节点缺 subagent → 回退 cli', () => {
    expect(pickProvider('atomic_node', { cli, api })).toBe(cli)
  })
  it('关联缺 cli → 回退 api', () => {
    expect(pickProvider('related_node', { api })).toBe(api)
  })
  it('全空 → undefined（编排据此 fail-open 放行）', () => {
    expect(pickProvider('parent_goal', {})).toBeUndefined()
  })
})

describe('providerChecker（JudgeProvider → 内联 InlineChecker，HITL 用）', () => {
  const ctx: CheckContext = {
    runId: 'r1', nodeId: 't2', rootIntent: '构建校验工具', subtaskPrompt: '顺手重写登录',
    siblings: [{ id: 't1', label: '写后端', status: 'completed' }], raw: {},
  }
  it('provider 判不一致 → checker 标 nodeId 到 affectedNodeIds', async () => {
    const v = await providerChecker(inconsistentForChecker).check(ctx)
    expect(v.consistent).toBe(false)
    expect(v.findings[0]!.affectedNodeIds).toEqual(['t2'])
  })
  it('provider null（fail-open）→ checker 放行', async () => {
    const flaky = makeJudgeProvider('flaky', async () => {
      throw new Error('down')
    })
    expect((await providerChecker(flaky).check(ctx)).consistent).toBe(true)
  })
})

const inconsistentForChecker = makeJudgeProvider('bad', async () => '{"consistent": false, "severity": "blocker", "finding": "越界重写", "suggestion": "收敛"}')
