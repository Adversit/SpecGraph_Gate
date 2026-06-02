import { describe, it, expect, afterEach } from 'vitest'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { rmSync } from 'node:fs'
import type { AtomicTaskNode } from '@specgraph/shared'
import { SqliteDb } from './db'
import { Store } from './store'

const now = () => '2026-06-01T00:00:00Z'
let dbPath = ''

afterEach(() => {
  if (dbPath) {
    try {
      rmSync(dbPath, { force: true })
    } catch {
      /* ignore */
    }
    dbPath = ''
  }
})

function tempDbPath() {
  dbPath = join(tmpdir(), `specgraph-test-${randomUUID()}.db`)
  return dbPath
}

describe('SQLite 持久化 + 重放重建', () => {
  it('重启后图、状态、经验都从事件/经验重建', () => {
    const path = tempDbPath()

    // —— 第一个进程：写入 ——
    const db1 = new SqliteDb(path)
    const s1 = new Store({ now, db: db1 })
    s1.ingest({
      source: 'generic', runId: 'r1', rootSummary: '构建工具', raw: [
        { type: 'phase_started', phaseId: 'p1', title: '开发' },
        { type: 'subagent_started', taskId: 't1', phaseId: 'p1', prompt: '写后端' },
        { type: 'test_run', taskId: 't1', command: 'vitest', passed: true, log: 'ok' },
        { type: 'subagent_finished', taskId: 't1', result: '后端完成', ok: true },
      ],
    })
    const v = s1.verify('r1', 't1')
    expect(v?.verified).toBe(true)
    db1.close()

    // —— 第二个进程：从同一文件重建 ——
    const db2 = new SqliteDb(path)
    const s2 = new Store({ now, db: db2 })

    const snap = s2.snapshot('r1')!
    expect(snap).toBeDefined()
    expect(snap.nodes.map((n) => n.id).sort()).toEqual(['p1', 'r1:root', 't1'])

    const t1 = snap.nodes.find((n) => n.id === 't1') as AtomicTaskNode
    expect(t1.status).toBe('verified') // 经验回写后的状态被重建
    expect(t1.result).toBe('后端完成')

    const detail = s2.nodeDetail('r1', 't1')!
    expect(detail.experience?.conclusion).toBe('后端完成')

    expect(s2.listRuns()[0]).toMatchObject({ runId: 'r1', source: 'generic' })
    db2.close()
  })

  it('run_summary 完成状态 + interrupt 打断状态被持久化', () => {
    const path = tempDbPath()
    const db1 = new SqliteDb(path)
    const s1 = new Store({ now, db: db1 })
    s1.ingest({ source: 'goal', runId: 'rA', raw: { hook_event_name: 'PreToolUse', tool_name: 'Agent', tool_use_id: 'u1', tool_input: { task: 'x' } } })
    s1.ingest({ source: 'goal', runId: 'rB', raw: { hook_event_name: 'Stop' } })
    s1.interrupt('rA')
    db1.close()

    const db2 = new SqliteDb(path)
    const s2 = new Store({ now, db: db2 })
    const byId = Object.fromEntries(s2.listRuns().map((r) => [r.runId, r.status]))
    expect(byId.rA).toBe('interrupted')
    expect(byId.rB).toBe('completed')
    db2.close()
  })

  it('布局位置被持久化并重建', () => {
    const path = tempDbPath()
    const db1 = new SqliteDb(path)
    const s1 = new Store({ now, db: db1 })
    s1.ingest({ source: 'generic', runId: 'r1', raw: [{ type: 'subagent_started', taskId: 't1', prompt: 'x' }] })
    s1.saveLayout('r1', { t1: { x: 120, y: 240 } })
    db1.close()

    const db2 = new SqliteDb(path)
    const s2 = new Store({ now, db: db2 })
    expect(s2.snapshot('r1')!.layout.t1).toEqual({ x: 120, y: 240 })
    db2.close()
  })
})
