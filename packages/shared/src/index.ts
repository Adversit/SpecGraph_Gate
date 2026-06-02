// @specgraph/contract —— 前后端共享的单一事实来源。
// 与「技术架构与数据契约 v0.1」§4 对应；改这里必须同步改架构 §4 并升版本。

// ─────────────────────────────────────────────────────────────
// 4.1 基础枚举（用 const 数组承载运行时校验，再派生联合类型）
// ─────────────────────────────────────────────────────────────
export const SOURCE_KINDS = ['goal', 'glidecode_teams', 'claude_workflow', 'generic'] as const
export type SourceKind = (typeof SOURCE_KINDS)[number]

export const RUN_MODES = ['interruptible', 'non_interruptible'] as const
export type RunMode = (typeof RUN_MODES)[number]

export const NODE_TYPES = ['root_intent', 'phase', 'atomic_task', 'evidence', 'gate_report', 'experience'] as const
export type NodeType = (typeof NODE_TYPES)[number]

export const NODE_STATUSES = [
  'pending', 'running', 'completed', 'verified',
  'needs_rework', 'needs_recheck', 'blocked', 'skipped', 'deprecated',
] as const
export type NodeStatus = (typeof NODE_STATUSES)[number]

export const EDGE_TYPES = [
  'belongs_to', 'depends_on', 'sequence_next', 'parallel_with',
  'affects', 'conflicts_with', 'verified_by', 'summarized_by',
] as const
export type EdgeType = (typeof EDGE_TYPES)[number]

// 节点来源（架构 §4.1）：前三者 = Claude Code 原始任务，derived = SpecGraph 派生。
// 红线：不凭空捏造拆解，派生节点必标 derived。前端按来源着色。
export const NODE_PROVENANCES = ['workflow_phase', 'teams_task', 'agent_call', 'derived'] as const
export type NodeProvenance = (typeof NODE_PROVENANCES)[number]

export const SEVERITIES = ['info', 'risk', 'critical_gap', 'blocker'] as const
export type Severity = (typeof SEVERITIES)[number]

export const GATE_VERDICTS = ['pass', 'review_required', 'needs_rework', 'blocked'] as const
export type GateVerdict = (typeof GATE_VERDICTS)[number]

export const GATE_KINDS = ['atomic_node', 'related_node', 'parent_goal', 'inline_consistency'] as const
export type GateKind = (typeof GATE_KINDS)[number]

// ─────────────────────────────────────────────────────────────
// 4.2 Run
// ─────────────────────────────────────────────────────────────
export type RunStatus = 'active' | 'completed' | 'interrupted'

export interface Run {
  runId: string
  projectId: string
  source: SourceKind
  runMode: RunMode
  rootIntentId: string
  graphId: string
  graphVersion: number
  status: RunStatus
  startedAt: string
  endedAt?: string
}

// ─────────────────────────────────────────────────────────────
// 4.3 ExecutionEvent（主数据源，判别联合）
// ─────────────────────────────────────────────────────────────
export interface BaseEvent {
  eventId: string
  runId: string
  ts: string
  raw?: unknown
}

export type FileChangeKind = 'add' | 'modify' | 'delete'
export type StructureOp = 'add' | 'deprecate' | 'adjust'

// EventCore：不含身份/时间字段的事件语义。Source Adapter 产出 EventCore[]，
// 由后端补 eventId / runId / ts 组成完整 ExecutionEvent。
export type EventCore =
  | { type: 'phase_started'; phaseId: string; title: string }
  | { type: 'phase_ended'; phaseId: string }
  | { type: 'subagent_started'; taskId: string; phaseId?: string; prompt: string; agentName?: string }
  | { type: 'subagent_finished'; taskId: string; result: string; ok: boolean }
  | { type: 'tool_called'; taskId?: string; tool: string; args: unknown }
  | { type: 'file_changed'; taskId?: string; path: string; changeKind: FileChangeKind }
  | { type: 'test_run'; taskId?: string; command: string; passed: boolean; log: string }
  | { type: 'structure_changed'; op: StructureOp; taskId: string; reason?: string }
  | { type: 'run_summary'; summary: string }

export type ExecutionEvent = BaseEvent & EventCore

export type ExecutionEventType = ExecutionEvent['type']

// ─────────────────────────────────────────────────────────────
// 4.4 节点
// ─────────────────────────────────────────────────────────────
export interface Position {
  x: number
  y: number
}

export interface NodeBase {
  id: string
  type: NodeType
  runId: string
  status: NodeStatus
  label: string
  provenance: NodeProvenance
  position?: Position
  createdByEventId: string
  replacedBy?: string[]
}

export interface AcceptanceCriterion {
  id: string
  text: string
  priority?: 'must' | 'should'
  evidenceIds: string[]
}

export interface ScopeBoundary {
  allowPaths: string[]
  denyPaths: string[]
  interfaceConstraints?: string[]
}

export interface NodeContract {
  deliverables: string[]
  assertions: string[]
  verifyBy: string[]
}

export interface AtomicTaskNode extends NodeBase {
  type: 'atomic_task'
  phaseId: string
  sourcePrompt: string
  goal?: string
  scope?: string[]
  acceptance?: AcceptanceCriterion[]
  result?: string
  evidenceIds: string[]
  gateReportIds: string[]
  experienceId?: string
  contract?: NodeContract
  scopeBoundary?: ScopeBoundary
}

export interface PhaseNode extends NodeBase {
  type: 'phase'
  atomicTaskIds: string[]
}

export interface RootIntentNode extends NodeBase {
  type: 'root_intent'
  summary: string
  nonGoals?: string[]
  successCriteria?: string[]
}

export type EvidenceKind = 'result' | 'diff' | 'test_log' | 'command' | 'manual'

export interface EvidenceNode extends NodeBase {
  type: 'evidence'
  kind: EvidenceKind
  payload: string
}

export interface GateReportNode extends NodeBase {
  type: 'gate_report'
  reportId: string
}

export interface ExperienceNode extends NodeBase {
  type: 'experience'
  summaryId: string
}

export type SpecGraphNode =
  | AtomicTaskNode
  | PhaseNode
  | RootIntentNode
  | EvidenceNode
  | GateReportNode
  | ExperienceNode

// ─────────────────────────────────────────────────────────────
// 4.5 边
// ─────────────────────────────────────────────────────────────
export interface SpecGraphEdge {
  id: string
  type: EdgeType
  source: string
  target: string
  note?: string
}

// ─────────────────────────────────────────────────────────────
// 4.6 图快照与增量
// ─────────────────────────────────────────────────────────────
export interface GraphSnapshot {
  projectId: string
  runId: string
  graphId: string
  graphVersion: number
  rootIntentId: string
  nodes: SpecGraphNode[]
  edges: SpecGraphEdge[]
  layout: Record<string, Position>
  generatedAt: string
}

export type GraphPatch = { eventId: string; graphVersion: number } & (
  | { type: 'node_added'; node: SpecGraphNode }
  | { type: 'node_updated'; nodeId: string; changes: Partial<SpecGraphNode> }
  | { type: 'node_deprecated'; nodeId: string; reason: string }
  | { type: 'edge_added'; edge: SpecGraphEdge }
  | { type: 'edge_removed'; edgeId: string }
  | { type: 'evidence_added'; nodeId: string; evidenceId: string }
  | { type: 'gate_completed'; nodeId: string; gateReportId: string; verdict: GateVerdict }
  | { type: 'run_interrupted'; by: 'user' | 'gate'; reason?: string }
  | { type: 'inline_check_started'; nodeId: string }
  | { type: 'inline_check_result'; nodeId: string; consistent: boolean; findings: GateFinding[] }
  | { type: 'feedback_sent'; nodeId: string; diff: string; suggestion: string }
)

export type GraphPatchType = GraphPatch['type']

/** 分配式 Omit：对判别联合的每个成员分别 Omit，保留各自专属字段。 */
export type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never

/** GraphPatch 去掉 eventId / graphVersion 后的核心（由引擎补齐）。 */
export type GraphPatchCore = DistributiveOmit<GraphPatch, 'eventId' | 'graphVersion'>

// ─────────────────────────────────────────────────────────────
// 4.7 Gate 结果与经验
// ─────────────────────────────────────────────────────────────
export interface GateFinding {
  severity: Severity
  finding: string
  evidence?: string
  affectedNodeIds: string[]
  suggestion?: string
  blocking: boolean
}

export interface GateReport {
  reportId: string
  runId: string
  kind: GateKind
  targetNodeIds: string[]
  verdict: GateVerdict
  passed: string[]
  findings: GateFinding[]
  attempt: number
  createdAt: string
}

// 经验沉淀 = 给执行主智能体的方法论（两段式），不是代码细节。架构 §4.7、PRD §9.16。
export interface ExperienceSummary {
  summaryId: string
  nodeId: string
  // ① 处理原则与方法
  principle: string // 处理这类问题应遵循的原则
  addedConstraints: string[] // 具体加了哪些关键词 / 约束条件
  // ② 原因分析
  problemSource: string // 问题的来源与具体表现
  conclusion: string // 分析后得出的结论
  reusableTo?: string // 可复用到哪类后续任务
}

// ─────────────────────────────────────────────────────────────
// 5. Source Adapter 接口
// ─────────────────────────────────────────────────────────────
export interface InlineVerdict {
  consistent: boolean
  findings: GateFinding[]
  suggestion?: string
}

// 判官抽象（架构 §7.2）：把「具体怎么调模型」从 Gate 解耦。
// 编排把 scoped 上下文渲染成 JudgePrompt，provider 随便换；失败返回 null → fail-open。
export interface JudgePrompt {
  system: string
  user: string
}

export interface JudgeProvider {
  name: string
  judge(prompt: JudgePrompt): Promise<InlineVerdict | null>
}

export type HookDecision = { action: 'allow' } | { action: 'block'; reason: string }

export interface SourceAdapter {
  kind: SourceKind
  runMode: RunMode
  supportsHitl: boolean
  /** 把原始来源 payload 归一化为事件核心（eventId / runId / ts 由后端补） */
  normalize(raw: unknown): EventCore[]
  toHitlDecision?(verdict: InlineVerdict): HookDecision
}

// ─────────────────────────────────────────────────────────────
// 运行时小工具（纯函数；无副作用、无 I/O）
// ─────────────────────────────────────────────────────────────

/** 单调递增序列（用于 eventId / graphVersion）。从 start 之后开始发号。 */
export function createSeq(start = 0): () => number {
  let n = start
  return () => ++n
}

/** 观察到的原始节点按来源标 provenance（SpecGraph 派生节点单独标 'derived'，不走这里）。 */
export function provenanceForSource(source: SourceKind): NodeProvenance {
  switch (source) {
    case 'claude_workflow':
      return 'workflow_phase'
    case 'glidecode_teams':
      return 'teams_task'
    case 'goal':
    case 'generic':
    default:
      return 'agent_call'
  }
}

export function isNodeStatus(v: unknown): v is NodeStatus {
  return typeof v === 'string' && (NODE_STATUSES as readonly string[]).includes(v)
}

export function isEdgeType(v: unknown): v is EdgeType {
  return typeof v === 'string' && (EDGE_TYPES as readonly string[]).includes(v)
}

export function isExecutionEventType(v: unknown): v is ExecutionEventType {
  return (
    typeof v === 'string' &&
    [
      'phase_started', 'phase_ended', 'subagent_started', 'subagent_finished',
      'tool_called', 'file_changed', 'test_run', 'structure_changed', 'run_summary',
    ].includes(v)
  )
}

export function isAtomicTaskNode(n: SpecGraphNode): n is AtomicTaskNode {
  return n.type === 'atomic_task'
}
export function isPhaseNode(n: SpecGraphNode): n is PhaseNode {
  return n.type === 'phase'
}
export function isRootIntentNode(n: SpecGraphNode): n is RootIntentNode {
  return n.type === 'root_intent'
}

/** 终止态：不应再自动流转。 */
export function isTerminalStatus(s: NodeStatus): boolean {
  return s === 'verified' || s === 'skipped' || s === 'deprecated'
}

/** 新建一张空图快照。 */
export function newGraphSnapshot(params: {
  projectId: string
  runId: string
  graphId: string
  rootIntentId: string
  generatedAt: string
}): GraphSnapshot {
  return {
    projectId: params.projectId,
    runId: params.runId,
    graphId: params.graphId,
    graphVersion: 0,
    rootIntentId: params.rootIntentId,
    nodes: [],
    edges: [],
    layout: {},
    generatedAt: params.generatedAt,
  }
}
