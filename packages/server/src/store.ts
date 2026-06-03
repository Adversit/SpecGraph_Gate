// Store：管理 Run、应用事件、SSE 广播、HITL 检查。
// 事件是事实源；注入 Db 则持久化并在重启时重放重建图（架构 §10）。不注入则纯内存。
import {
  createSeq,
  type GraphPatch,
  type GraphSnapshot,
  type SourceKind,
  type Run,
  type ExecutionEvent,
  type InlineVerdict,
  type HookDecision,
  type GateReport,
  type ExperienceSummary,
  provenanceForSource,
} from '@specgraph/shared'
import { GraphEngine, type StoredEvidence } from './graph/engine'
import { getAdapter } from './adapters'
import { buildConsistencyReport, type ConsistencyReport } from './gate/report'
import { runAtomicNodeGate } from './gate/gates'
import { buildExperience } from './gate/experience'
import { type ProviderSet } from './gate/providers'
import { runReview, planReview } from './review/orchestrator'
import { assembleScope } from './review/scope'
import { renderPrompt } from './review/render'
import { allowAllChecker, type InlineChecker } from './checker'
import type { Db } from './db'

export { allowAllChecker } from './checker'
export type { InlineChecker, CheckContext } from './checker'

type Subscriber = (p: GraphPatch) => void

interface RunState {
  run: Run
  engine: GraphEngine
  events: ExecutionEvent[]
  patches: GraphPatch[]
  subscribers: Set<Subscriber>
}

export interface StoreOptions {
  now?: () => string
  checker?: InlineChecker
  /** 事后多范围审查的判官集合（订阅优先）。不传则审查 fail-open 全放行（测试/离线安全）。 */
  providers?: ProviderSet
  /** 运行中（inline）一致性检查默认开关。默认 false=纯观察建图；true 才在执行中调判官。 */
  inlineEnabled?: boolean
  projectId?: string
  db?: Db
}

export class Store {
  private runs = new Map<string, RunState>()
  private eventSeq = createSeq(0)
  private now: () => string
  private checker: InlineChecker
  private providers: ProviderSet
  private inlineEnabled: boolean
  private projectId: string
  private db?: Db

  constructor(opts: StoreOptions = {}) {
    this.now = opts.now ?? (() => new Date().toISOString())
    this.checker = opts.checker ?? allowAllChecker
    this.providers = opts.providers ?? {}
    this.inlineEnabled = opts.inlineEnabled ?? false
    this.projectId = opts.projectId ?? 'local'
    this.db = opts.db
    if (this.db) this.restore(this.db)
  }

  /** 运行中一致性检查开关（前端控制）。关 = 纯观察建图，不调判官、零 LLM 成本。 */
  setInlineCheck(enabled: boolean): void {
    this.inlineEnabled = enabled
  }
  getConfig(): { inlineCheckEnabled: boolean } {
    return { inlineCheckEnabled: this.inlineEnabled }
  }

  /** 从 Db 重放事件 + 经验 + 布局，重建内存图。 */
  private restore(db: Db): void {
    for (const { run, rootSummary } of db.loadRuns()) {
      const rs = this.makeRunState(run, rootSummary)
      this.runs.set(run.runId, rs)
      for (const pe of db.loadEvents(run.runId)) {
        const ev = { ...pe.core, eventId: this.evId(), runId: run.runId, ts: pe.ts } as ExecutionEvent
        rs.events.push(ev)
        rs.engine.apply(ev) // 重放：不广播、不再持久化
      }
      for (const exp of db.loadExperiences(run.runId)) rs.engine.verifyNode(exp.nodeId, exp, this.evId())
      const snap = rs.engine.getSnapshot()
      for (const l of db.loadLayout(run.runId)) {
        const n = snap.nodes.find((x) => x.id === l.nodeId)
        if (n) n.position = { x: l.x, y: l.y }
        snap.layout[l.nodeId] = { x: l.x, y: l.y }
      }
      rs.run.graphVersion = snap.graphVersion
    }
  }

  private makeRunState(run: Run, rootSummary: string): RunState {
    const engine = new GraphEngine({
      projectId: run.projectId, runId: run.runId, graphId: run.graphId,
      rootIntentId: run.rootIntentId, rootSummary, generatedAt: run.startedAt,
      provenance: provenanceForSource(run.source),
    })
    return { run, engine, events: [], patches: [], subscribers: new Set() }
  }

  private ensureRun(runId: string, source: SourceKind, rootSummary: string): RunState {
    let rs = this.runs.get(runId)
    if (rs) return rs
    const adapter = getAdapter(source)
    const run: Run = {
      runId, projectId: this.projectId, source, runMode: adapter.runMode,
      rootIntentId: `${runId}:root`, graphId: `${runId}:g`, graphVersion: 0, status: 'active', startedAt: this.now(),
    }
    rs = this.makeRunState(run, rootSummary)
    this.runs.set(runId, rs)
    this.db?.upsertRun(run, rootSummary)
    return rs
  }

  private broadcast(rs: RunState, p: GraphPatch): void {
    rs.patches.push(p)
    for (const fn of rs.subscribers) fn(p)
  }

  /** 观察通路：归一化 → 补身份 → 归约 → 广播。返回本次产生的 Patch。 */
  ingest(params: { source: SourceKind; runId: string; rootSummary?: string; raw: unknown }): GraphPatch[] {
    const adapter = getAdapter(params.source)
    const cores = adapter.normalize(params.raw)
    const rs = this.ensureRun(params.runId, params.source, params.rootSummary ?? '')
    const out: GraphPatch[] = []
    for (const core of cores) {
      const ev = { ...core, eventId: this.evId(), runId: params.runId, ts: this.now() } as ExecutionEvent
      rs.events.push(ev)
      this.db?.appendEvent(params.runId, core, ev.ts)
      for (const p of rs.engine.apply(ev)) {
        this.broadcast(rs, p)
        out.push(p)
      }
      if (core.type === 'run_summary') {
        rs.run.status = 'completed'
        rs.run.endedAt = this.now()
        this.db?.setRunStatus(rs.run.runId, 'completed', rs.run.endedAt)
      }
    }
    rs.run.graphVersion = rs.engine.getSnapshot().graphVersion
    return out
  }

  /** HITL 通路：先观察（建节点），再内联检测，发控制 Patch，返回给 hook 的裁决。 */
  async hitlCheck(params: { source: SourceKind; runId: string; raw: unknown; rootSummary?: string }): Promise<{
    decision: HookDecision
    verdict: InlineVerdict
  }> {
    const adapter = getAdapter(params.source)
    this.ingest(params) // 先把 PreToolUse(Agent) 当观察事件建出节点
    const rs = this.ensureRun(params.runId, params.source, params.rootSummary ?? '')
    const cores = adapter.normalize(params.raw)
    const started = cores.find((c) => c.type === 'subagent_started')
    const taskId = started?.taskId

    if (!adapter.supportsHitl) return { decision: { action: 'allow' }, verdict: { consistent: true, findings: [] } }
    // 运行中检查开关：关 → 已建图（上面 ingest），直接放行，不调判官（纯观察、零 LLM 成本）。
    if (!this.inlineEnabled) return { decision: { action: 'allow' }, verdict: { consistent: true, findings: [] } }

    if (taskId) this.broadcast(rs, rs.engine.applyControl({ type: 'inline_check_started', nodeId: taskId }, this.evId()))

    const snap = rs.engine.getSnapshot()
    const rootNode = rs.engine.getNode(snap.rootIntentId)
    const verdict = await this.checker.check({
      runId: params.runId,
      nodeId: taskId,
      rootIntent: rootNode && rootNode.type === 'root_intent' ? rootNode.summary : '',
      subtaskPrompt: started?.prompt ?? '',
      siblings: snap.nodes
        .filter((n) => n.type === 'atomic_task' && n.id !== taskId)
        .map((n) => ({ id: n.id, label: n.label, status: n.status })),
      raw: params.raw,
    })
    if (taskId) {
      this.broadcast(rs, rs.engine.applyControl({ type: 'inline_check_result', nodeId: taskId, consistent: verdict.consistent, findings: verdict.findings }, this.evId()))
      if (!verdict.consistent) {
        this.broadcast(rs, rs.engine.applyControl({ type: 'feedback_sent', nodeId: taskId, diff: verdict.findings.map((f) => f.finding).join('; '), suggestion: verdict.suggestion ?? '' }, this.evId()))
      }
    }
    rs.run.graphVersion = rs.engine.getSnapshot().graphVersion
    const decision: HookDecision = adapter.toHitlDecision ? adapter.toHitlDecision(verdict) : { action: 'allow' }
    return { decision, verdict }
  }

  /** 人工强制打断。 */
  interrupt(runId: string, reason?: string): GraphPatch | undefined {
    const rs = this.runs.get(runId)
    if (!rs) return undefined
    rs.run.status = 'interrupted'
    this.db?.setRunStatus(runId, 'interrupted')
    const patch = rs.engine.applyControl({ type: 'run_interrupted', by: 'user', reason }, this.evId())
    this.broadcast(rs, patch)
    rs.run.graphVersion = rs.engine.getSnapshot().graphVersion
    return patch
  }

  snapshot(runId: string): GraphSnapshot | undefined {
    return this.runs.get(runId)?.engine.getSnapshot()
  }

  /** 跑事后 Gate，产出一致性报告。 */
  report(runId: string): ConsistencyReport | undefined {
    const rs = this.runs.get(runId)
    if (!rs) return undefined
    return buildConsistencyReport(rs.engine.getSnapshot(), {
      evidenceKinds: (nodeId) => rs.engine.getEvidenceFor(nodeId).map((e) => e.kind),
      nextId: () => `gr-${this.eventSeq()}`,
      now: this.now,
    })
  }

  nodeDetail(
    runId: string,
    nodeId: string,
  ): { node: unknown; evidence: StoredEvidence[]; experience?: ExperienceSummary; gateReports: GateReport[] } | undefined {
    const rs = this.runs.get(runId)
    const node = rs?.engine.getNode(nodeId)
    if (!rs || !node) return undefined
    const experience = rs.engine.getExperienceForNode(nodeId)
    return {
      node,
      evidence: rs.engine.getEvidenceFor(nodeId),
      gateReports: rs.engine.getGateReportsFor(nodeId),
      ...(experience ? { experience } : {}),
    }
  }

  /** 事后多范围审查：读图 → planReview → runReview（scoped 派发判官）→ 结论标注节点 + SSE 广播。 */
  async review(runId: string): Promise<GateReport[]> {
    const rs = this.runs.get(runId)
    if (!rs) return []
    const snap = rs.engine.getSnapshot()
    const reports = await runReview(snap, planReview(snap), this.providers, assembleScope, renderPrompt, () => ({
      reportId: `gr-${this.eventSeq()}`,
      createdAt: this.now(),
    }))
    for (const r of reports) this.broadcast(rs, rs.engine.recordGate(r, this.evId()))
    rs.run.graphVersion = rs.engine.getSnapshot().graphVersion
    return reports
  }

  /** 经验写回：跑 Atomic Gate，通过则置 verified 并生成经验摘要；否则返回不通过原因。 */
  verify(runId: string, nodeId: string): { verified: boolean; report: GateReport; experience?: ExperienceSummary } | undefined {
    const rs = this.runs.get(runId)
    const node = rs?.engine.getNode(nodeId)
    if (!rs || !node || node.type !== 'atomic_task') return undefined
    const evidence = rs.engine.getEvidenceFor(nodeId)
    const report = runAtomicNodeGate(node, evidence.map((e) => e.kind), { reportId: this.evId(), createdAt: this.now() })
    if (report.verdict !== 'pass') {
      // 不通过也记录成节点标注（让详情面板/图能看到为什么没过）
      this.broadcast(rs, rs.engine.recordGate(report, this.evId()))
      rs.run.graphVersion = rs.engine.getSnapshot().graphVersion
      return { verified: false, report }
    }

    const experience = buildExperience(node, { summaryId: `exp-${this.eventSeq()}` })
    this.db?.saveExperience(runId, experience)
    for (const p of rs.engine.verifyNode(nodeId, experience, this.evId())) this.broadcast(rs, p)
    rs.run.graphVersion = rs.engine.getSnapshot().graphVersion
    return { verified: true, report, experience }
  }

  /** 保存用户拖拽的节点位置。 */
  saveLayout(runId: string, positions: Record<string, { x: number; y: number }>): boolean {
    const rs = this.runs.get(runId)
    if (!rs) return false
    const snap = rs.engine.getSnapshot()
    for (const [nodeId, p] of Object.entries(positions)) {
      const n = snap.nodes.find((x) => x.id === nodeId)
      if (n) n.position = p
      snap.layout[nodeId] = p
    }
    this.db?.saveLayout(runId, positions)
    return true
  }

  listRuns(): Run[] {
    return [...this.runs.values()].map((rs) => rs.run)
  }

  /** Run 概览（含节点/已验证计数）——给前端「历史 + 并行」侧栏做实时总览。 */
  listRunSummaries(): Array<Run & { nodeCount: number; verifiedCount: number; reviewedCount: number }> {
    return [...this.runs.values()].map((rs) => {
      const nodes = rs.engine.getSnapshot().nodes.filter((n) => n.type === 'atomic_task' || n.type === 'phase')
      const verifiedCount = nodes.filter((n) => n.status === 'verified').length
      const reviewedCount = nodes.filter((n) => rs.engine.getGateReportsFor(n.id).length > 0).length
      return { ...rs.run, nodeCount: nodes.length, verifiedCount, reviewedCount }
    })
  }

  patchesAfter(runId: string, afterVersion: number): GraphPatch[] {
    const rs = this.runs.get(runId)
    if (!rs) return []
    return rs.patches.filter((p) => p.graphVersion > afterVersion)
  }

  subscribe(runId: string, fn: Subscriber): () => void {
    const rs = this.runs.get(runId)
    if (!rs) return () => {}
    rs.subscribers.add(fn)
    return () => rs.subscribers.delete(fn)
  }

  private evId(): string {
    return `e${this.eventSeq()}`
  }
}
