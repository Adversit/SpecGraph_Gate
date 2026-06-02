// GraphEngine —— 把 ExecutionEvent 归约为图（节点/边）并产出增量 Patch。
// 对应架构 §8「图引擎与同步」。纯内存、确定性（无随机/时钟），便于测试与事件重放。
import {
  type ExecutionEvent,
  type GraphPatch,
  type GraphPatchCore,
  type DistributiveOmit,
  type GraphSnapshot,
  type SpecGraphNode,
  type SpecGraphEdge,
  type AtomicTaskNode,
  type PhaseNode,
  type EvidenceKind,
  type NodeStatus,
  type NodeProvenance,
  type ExperienceSummary,
  type GateReport,
  newGraphSnapshot,
} from '@specgraph/shared'

export interface StoredEvidence {
  evidenceId: string
  nodeId: string
  kind: EvidenceKind
  payload: string
}

/** 控制类 Patch 的核心（去掉 eventId / graphVersion），用于 applyControl。 */
export type ControlPatchCore = DistributiveOmit<
  Extract<GraphPatch, { type: 'run_interrupted' | 'inline_check_started' | 'inline_check_result' | 'feedback_sent' }>,
  'eventId' | 'graphVersion'
>

export interface GraphEngineInit {
  projectId: string
  runId: string
  graphId: string
  rootIntentId: string
  rootSummary: string
  generatedAt: string
  /** 观察到的原始节点的来源标记（按 Run.source 推导）。SpecGraph 派生节点单独标 'derived'。 */
  provenance: NodeProvenance
}

export class GraphEngine {
  private snapshot: GraphSnapshot
  private evidence = new Map<string, StoredEvidence>()
  private evidenceCounter = 0
  private experiences = new Map<string, ExperienceSummary>()
  private gateReports = new Map<string, GateReport>()
  /** 观察到的原始节点统一打这个来源标记。 */
  private readonly originProvenance: NodeProvenance

  constructor(init: GraphEngineInit) {
    this.originProvenance = init.provenance
    this.snapshot = newGraphSnapshot({
      projectId: init.projectId,
      runId: init.runId,
      graphId: init.graphId,
      rootIntentId: init.rootIntentId,
      generatedAt: init.generatedAt,
    })
    // 根目标节点直接进初始快照（version 0），不作为 Patch
    this.snapshot.nodes.push({
      id: init.rootIntentId,
      type: 'root_intent',
      runId: init.runId,
      status: 'running',
      label: init.rootSummary || 'Root Intent',
      provenance: this.originProvenance,
      createdByEventId: 'init',
      summary: init.rootSummary,
    })
  }

  getSnapshot(): GraphSnapshot {
    return this.snapshot
  }

  getNode(id: string): SpecGraphNode | undefined {
    return this.snapshot.nodes.find((n) => n.id === id)
  }

  getEvidenceFor(nodeId: string): StoredEvidence[] {
    return [...this.evidence.values()].filter((e) => e.nodeId === nodeId)
  }

  /** 控制类 Patch（打断 / 内联检测 / 反馈）：只 bump 版本，不改图结构。 */
  applyControl(core: ControlPatchCore, eventId: string): GraphPatch {
    return this.commit(core, eventId)
  }

  /** 经验写回：把节点置 verified 并绑定经验摘要。返回产生的 Patch。 */
  verifyNode(nodeId: string, summary: ExperienceSummary, eventId: string): GraphPatch[] {
    this.experiences.set(summary.summaryId, summary)
    return [
      this.commit(
        { type: 'node_updated', nodeId, changes: { status: 'verified', experienceId: summary.summaryId } as Partial<SpecGraphNode> },
        eventId,
      ),
    ]
  }

  getExperienceForNode(nodeId: string): ExperienceSummary | undefined {
    return [...this.experiences.values()].find((e) => e.nodeId === nodeId)
  }

  /** 记录一次 Gate/审查结论：存报告 + 发 gate_completed Patch（结论只标注节点，不改图结构）。 */
  recordGate(report: GateReport, eventId: string): GraphPatch {
    this.gateReports.set(report.reportId, report)
    return this.commit(
      { type: 'gate_completed', nodeId: report.targetNodeIds[0] ?? '', gateReportId: report.reportId, verdict: report.verdict },
      eventId,
    )
  }

  getGateReportsFor(nodeId: string): GateReport[] {
    return [...this.gateReports.values()].filter((r) => r.targetNodeIds.includes(nodeId))
  }

  /** 提交一个 Patch：bump 版本 → 应用到快照 → 返回完整 Patch。 */
  private commit(core: GraphPatchCore, eventId: string): GraphPatch {
    const full = { ...core, eventId, graphVersion: ++this.snapshot.graphVersion } as GraphPatch
    this.applyToSnapshot(full)
    return full
  }

  /** 归约一个事件 → 0..n 个 Patch（已应用到内部快照）。 */
  apply(ev: ExecutionEvent): GraphPatch[] {
    const out: GraphPatch[] = []
    const emit = (p: GraphPatchCore): void => {
      out.push(this.commit(p, ev.eventId))
    }

    switch (ev.type) {
      case 'phase_started': {
        const node: PhaseNode = {
          id: ev.phaseId, type: 'phase', runId: ev.runId, status: 'running',
          label: ev.title, provenance: this.originProvenance, createdByEventId: ev.eventId, atomicTaskIds: [],
        }
        emit({ type: 'node_added', node })
        emit({ type: 'edge_added', edge: edge('belongs_to', ev.phaseId, this.snapshot.rootIntentId) })
        break
      }
      case 'phase_ended': {
        if (this.getNode(ev.phaseId)) emit({ type: 'node_updated', nodeId: ev.phaseId, changes: { status: 'completed' } })
        break
      }
      case 'subagent_started': {
        const parentId = ev.phaseId && this.getNode(ev.phaseId) ? ev.phaseId : this.snapshot.rootIntentId
        const node: AtomicTaskNode = {
          id: ev.taskId, type: 'atomic_task', runId: ev.runId, status: 'running',
          label: ev.agentName || shorten(ev.prompt), provenance: this.originProvenance, createdByEventId: ev.eventId,
          phaseId: parentId, sourcePrompt: ev.prompt, evidenceIds: [], gateReportIds: [],
        }
        emit({ type: 'node_added', node })
        emit({ type: 'edge_added', edge: edge('belongs_to', ev.taskId, parentId) })
        break
      }
      case 'subagent_finished': {
        if (!this.getNode(ev.taskId)) break
        const status: NodeStatus = ev.ok ? 'completed' : 'needs_rework'
        emit({ type: 'node_updated', nodeId: ev.taskId, changes: { status, result: ev.result } as Partial<SpecGraphNode> })
        const evidenceId = this.addEvidence(ev.taskId, 'result', ev.result)
        emit({ type: 'evidence_added', nodeId: ev.taskId, evidenceId })
        break
      }
      case 'file_changed': {
        if (!ev.taskId || !this.getNode(ev.taskId)) break
        const evidenceId = this.addEvidence(ev.taskId, 'diff', `${ev.changeKind} ${ev.path}`)
        emit({ type: 'evidence_added', nodeId: ev.taskId, evidenceId })
        break
      }
      case 'test_run': {
        if (!ev.taskId || !this.getNode(ev.taskId)) break
        const evidenceId = this.addEvidence(ev.taskId, 'test_log', `${ev.command}\n${ev.log}`)
        emit({ type: 'evidence_added', nodeId: ev.taskId, evidenceId })
        if (!ev.passed) emit({ type: 'node_updated', nodeId: ev.taskId, changes: { status: 'needs_rework' } })
        break
      }
      case 'structure_changed': {
        if (ev.op === 'deprecate' && this.getNode(ev.taskId)) {
          emit({ type: 'node_deprecated', nodeId: ev.taskId, reason: ev.reason ?? '' })
        }
        // add / adjust 由后续 subagent_started / node_updated 事件体现
        break
      }
      case 'tool_called':   // 太细，不入图（仅日志）
      case 'run_summary':   // 由 store 记到 Run
        break
    }
    return out
  }

  private addEvidence(nodeId: string, kind: EvidenceKind, payload: string): string {
    const evidenceId = `ev-${++this.evidenceCounter}`
    this.evidence.set(evidenceId, { evidenceId, nodeId, kind, payload })
    return evidenceId
  }

  private applyToSnapshot(p: GraphPatch): void {
    const s = this.snapshot
    switch (p.type) {
      case 'node_added':
        s.nodes.push(p.node)
        if (p.node.type === 'atomic_task') {
          const phase = s.nodes.find((n) => n.id === (p.node as AtomicTaskNode).phaseId)
          if (phase && phase.type === 'phase') phase.atomicTaskIds.push(p.node.id)
        }
        break
      case 'node_updated': {
        const n = s.nodes.find((x) => x.id === p.nodeId)
        if (n) Object.assign(n, p.changes)
        break
      }
      case 'node_deprecated': {
        const n = s.nodes.find((x) => x.id === p.nodeId)
        if (n) n.status = 'deprecated'
        break
      }
      case 'edge_added':
        if (!s.edges.some((e) => e.id === p.edge.id)) s.edges.push(p.edge)
        break
      case 'edge_removed':
        s.edges = s.edges.filter((e) => e.id !== p.edgeId)
        break
      case 'evidence_added': {
        const n = s.nodes.find((x) => x.id === p.nodeId)
        if (n && n.type === 'atomic_task') n.evidenceIds.push(p.evidenceId)
        break
      }
      case 'gate_completed': {
        const n = s.nodes.find((x) => x.id === p.nodeId)
        if (n && n.type === 'atomic_task') n.gateReportIds.push(p.gateReportId)
        break
      }
      // HITL/日志类 Patch（run_interrupted / inline_check_* / feedback_sent）不改结构
      default:
        break
    }
  }
}

function edge(type: SpecGraphEdge['type'], source: string, target: string): SpecGraphEdge {
  return { id: `${type}:${source}->${target}`, type, source, target }
}

function shorten(s: string, max = 40): string {
  const oneLine = s.replace(/\s+/g, ' ').trim()
  return oneLine.length > max ? oneLine.slice(0, max) + '…' : oneLine
}
