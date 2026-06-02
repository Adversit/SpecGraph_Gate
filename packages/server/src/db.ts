// 持久化层（node:sqlite，零依赖、免原生编译）。
// 事件是事实源：runs + events + experiences + layout；重启时重放事件重建图（架构 §10）。
// 通过 Db 接口注入 Store；不注入则纯内存（测试默认）。
import { DatabaseSync } from 'node:sqlite'
import type { Run, RunStatus, EventCore, ExperienceSummary } from '@specgraph/shared'

export interface PersistedRun {
  run: Run
  rootSummary: string
}
export interface PersistedEvent {
  runId: string
  core: EventCore
  ts: string
}
export interface PersistedLayout {
  runId: string
  nodeId: string
  x: number
  y: number
}

export interface Db {
  upsertRun(run: Run, rootSummary: string): void
  setRunStatus(runId: string, status: RunStatus, endedAt?: string): void
  appendEvent(runId: string, core: EventCore, ts: string): void
  saveExperience(runId: string, exp: ExperienceSummary): void
  saveLayout(runId: string, positions: Record<string, { x: number; y: number }>): void
  loadRuns(): PersistedRun[]
  loadEvents(runId: string): PersistedEvent[]
  loadExperiences(runId: string): ExperienceSummary[]
  loadLayout(runId: string): PersistedLayout[]
  close(): void
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS runs (
  runId TEXT PRIMARY KEY, projectId TEXT, source TEXT, runMode TEXT,
  rootIntentId TEXT, graphId TEXT, status TEXT, rootSummary TEXT,
  startedAt TEXT, endedAt TEXT
);
CREATE TABLE IF NOT EXISTS events (
  seq INTEGER PRIMARY KEY AUTOINCREMENT, runId TEXT, core TEXT, ts TEXT
);
CREATE TABLE IF NOT EXISTS experiences (
  summaryId TEXT PRIMARY KEY, runId TEXT, nodeId TEXT, payload TEXT
);
CREATE TABLE IF NOT EXISTS layout (
  runId TEXT, nodeId TEXT, x REAL, y REAL, PRIMARY KEY(runId, nodeId)
);
`

export class SqliteDb implements Db {
  private db: DatabaseSync

  constructor(path: string) {
    this.db = new DatabaseSync(path)
    this.db.exec(SCHEMA)
  }

  upsertRun(run: Run, rootSummary: string): void {
    this.db
      .prepare(
        `INSERT INTO runs (runId, projectId, source, runMode, rootIntentId, graphId, status, rootSummary, startedAt, endedAt)
         VALUES (?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT(runId) DO UPDATE SET status=excluded.status, endedAt=excluded.endedAt`,
      )
      .run(
        run.runId, run.projectId, run.source, run.runMode, run.rootIntentId,
        run.graphId, run.status, rootSummary, run.startedAt, run.endedAt ?? null,
      )
  }

  setRunStatus(runId: string, status: RunStatus, endedAt?: string): void {
    this.db.prepare(`UPDATE runs SET status=?, endedAt=? WHERE runId=?`).run(status, endedAt ?? null, runId)
  }

  appendEvent(runId: string, core: EventCore, ts: string): void {
    this.db.prepare(`INSERT INTO events (runId, core, ts) VALUES (?,?,?)`).run(runId, JSON.stringify(core), ts)
  }

  saveExperience(runId: string, exp: ExperienceSummary): void {
    this.db
      .prepare(
        `INSERT INTO experiences (summaryId, runId, nodeId, payload) VALUES (?,?,?,?)
         ON CONFLICT(summaryId) DO UPDATE SET payload=excluded.payload`,
      )
      .run(exp.summaryId, runId, exp.nodeId, JSON.stringify(exp))
  }

  saveLayout(runId: string, positions: Record<string, { x: number; y: number }>): void {
    const stmt = this.db.prepare(
      `INSERT INTO layout (runId, nodeId, x, y) VALUES (?,?,?,?)
       ON CONFLICT(runId, nodeId) DO UPDATE SET x=excluded.x, y=excluded.y`,
    )
    for (const [nodeId, p] of Object.entries(positions)) stmt.run(runId, nodeId, p.x, p.y)
  }

  loadRuns(): PersistedRun[] {
    const rows = this.db.prepare(`SELECT * FROM runs`).all() as Array<Record<string, unknown>>
    return rows.map((r) => ({
      rootSummary: String(r.rootSummary ?? ''),
      run: {
        runId: String(r.runId), projectId: String(r.projectId), source: r.source as Run['source'],
        runMode: r.runMode as Run['runMode'], rootIntentId: String(r.rootIntentId), graphId: String(r.graphId),
        graphVersion: 0, status: r.status as RunStatus, startedAt: String(r.startedAt),
        ...(r.endedAt ? { endedAt: String(r.endedAt) } : {}),
      },
    }))
  }

  loadEvents(runId: string): PersistedEvent[] {
    const rows = this.db.prepare(`SELECT runId, core, ts FROM events WHERE runId=? ORDER BY seq`).all(runId) as Array<Record<string, unknown>>
    return rows.map((r) => ({ runId: String(r.runId), core: JSON.parse(String(r.core)) as EventCore, ts: String(r.ts) }))
  }

  loadExperiences(runId: string): ExperienceSummary[] {
    const rows = this.db.prepare(`SELECT payload FROM experiences WHERE runId=?`).all(runId) as Array<Record<string, unknown>>
    return rows.map((r) => JSON.parse(String(r.payload)) as ExperienceSummary)
  }

  loadLayout(runId: string): PersistedLayout[] {
    const rows = this.db.prepare(`SELECT runId, nodeId, x, y FROM layout WHERE runId=?`).all(runId) as Array<Record<string, unknown>>
    return rows.map((r) => ({ runId: String(r.runId), nodeId: String(r.nodeId), x: Number(r.x), y: Number(r.y) }))
  }

  close(): void {
    this.db.close()
  }
}
