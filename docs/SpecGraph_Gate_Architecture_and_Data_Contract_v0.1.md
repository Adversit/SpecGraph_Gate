# SpecGraph Gate 技术架构与数据契约

> 版本：v0.1（首版草稿）
> 文档类型：技术架构 / 数据契约
> 上游依据：PRD v0.4、前端技术选型报告
> 定位：把「做什么」（PRD）翻译成「怎么搭」——系统架构、核心数据模型、Source Adapter 接口、事件捕获与 hook 接入、API/SSE 契约、持久化。

---

## 1. 文档目的与范围

本文档回答四个问题：

1. SpecGraph Gate 由哪些组件构成，数据怎么流动。
2. 贯穿前后端的核心数据模型（数据契约）长什么样。
3. 如何从一次多智能体执行中**实时捕获事件**，以及可中断场景下如何**注入 HITL**。
4. 前后端通过什么 **API / SSE 契约**联动，数据存在哪。

**不在本文档范围**：具体代码实现、组件级 UI 细节、详细测试用例（验收标准见 PRD §15 与前端报告 §13，实现时按模块 TDD）。

---

## 2. 已锁定的关键决策

| 维度 | 决策 | 影响 |
|---|---|---|
| 后端技术栈 | Node.js + TypeScript | 与前端共享一套 TS 类型 / Schema；事件与图天然 JSON |
| 产品形态 | 本地单用户开发工具 | 本地后端服务 + 本地 Web UI，跟随 AI Coding 跑在开发机上 |
| 持久化 | SQLite（单文件） | 零运维，够用；多用户/远程留待后续 |
| 首个可中断适配器 | `/goal` 命令 | HITL 闭环与 spike 首个落地目标 |
| 不可中断适配器 | Claude Code Workflow | 只观察，不注入 HITL |
| LLM | Claude API（Anthropic SDK） | 内联一致性检测子智能体、L2/L3 语义 Gate |

---

## 3. 系统总览

### 3.1 架构图

```text
┌────────────────────────────────────────────────────────────────┐
│  AI Coding 运行环境（Claude Code：/goal、teams、Workflow…）       │
│    主智能体 + 子智能体执行                                         │
└───────────────┬───────────────────────────┬────────────────────┘
                │ hook 事件（stdin JSON）      │ HITL：PreToolUse 同步阻塞/放行
                ▼                             ▲
        ┌───────────────────────────────────────────┐
        │  Hook Bridge（settings.json 注册的薄脚本）   │
        │  - 观察事件 → POST /ingest                   │
        │  - HITL：等待后端裁决 → 返回 allow / block+reason │
        └───────────────┬───────────────────────────┘
                        │ HTTP（本地回环）
                        ▼
┌──────────────────────────────────────────────────────────────┐
│  后端服务（Node + TypeScript）                                  │
│  ┌────────────┐ ┌──────────────┐ ┌──────────────┐ ┌─────────┐ │
│  │Source      │ │Graph Engine  │ │Gate Engine   │ │Persist. │ │
│  │Adapter     │→│事件→图派生     │ │事后 Gate +    │ │SQLite   │ │
│  │(归一化事件) │ │+ Patch + 版本 │ │内联一致性 Gate │ │         │ │
│  └────────────┘ └──────┬───────┘ └──────┬───────┘ └─────────┘ │
│         REST(快照/详情/布局)  +  SSE(增量事件流)                  │
│                          │  ▲ Claude API（内联检测 / 语义 Gate） │
└──────────────────────────┼──┼───────────────────────────────────┘
                           │  │
                           ▼  │
              ┌────────────────────────────┐
              │  前端 Web UI（React Flow）   │
              │  快照初始化 + SSE 实时增量    │
              └────────────────────────────┘
```

### 3.2 三条数据通路

1. **观察通路（所有场景）**：执行事件 → Hook Bridge → `/ingest` → Source Adapter 归一化 → Graph Engine 派生图 → SSE 推送给 UI。
2. **HITL 通路（仅可中断，如 `/goal`）**：子任务边界触发 PreToolUse hook → Bridge 同步等待后端 → Gate Engine 跑内联一致性检测 → 一致返回 `allow`；不一致返回 `block + 差异点/建议`，反馈进主智能体。
3. **图同步通路**：主智能体响应反馈、调整结构 → 后续事件再次进入观察通路 → Graph Engine 生成增量 Patch（增/删/改节点）→ SSE 推送。

### 3.3 组件职责

- **Hook Bridge**：极薄的胶水脚本（注册在 Claude Code `settings.json` 的 hooks 里）。把 hook 的 stdin JSON 转发给本地后端；HITL 场景下同步等待裁决并按 hook 协议返回 allow/block。**不含业务逻辑。**
- **Source Adapter**：把某来源的原始事件归一化为标准 `ExecutionEvent`，并声明该来源的 `RunMode` 与可中断接入点（见 §5）。
- **Graph Engine**：消费事件流，自底向上派生 / 更新 Workflow Trace Graph，产出 `GraphPatch` 与 `graphVersion`（见 §8）。
- **Gate Engine**：跑事后/旁路三类 Gate 与可中断场景的内联一致性 Gate；输出结构化 `GateReport`（见 §7）。
- **Persistence**：SQLite 存事件、图快照、Gate 报告、经验、布局（见 §10）。
- **API/SSE 层**：REST 提供快照/详情/布局；SSE 推增量事件（见 §9）。
- **前端**：见前端选型报告。

---

## 4. 核心数据模型（数据契约）

> 这是前后端共享的权威定义，置于一个共享 TS 包 `@specgraph/shared`，前端与后端同时引用。下列类型即「单一事实来源」。

### 4.1 基础枚举

```ts
type SourceKind = 'goal' | 'glidecode_teams' | 'claude_workflow' | 'generic'

type RunMode = 'interruptible' | 'non_interruptible'

type NodeType =
  | 'root_intent' | 'phase' | 'atomic_task'
  | 'evidence' | 'gate_report' | 'experience'

// 节点来源：区分「Claude Code 给的原始任务」与「SpecGraph 自己派生的更细原子节点」。
// 红线：不凭空捏造拆解；派生节点必须标 'derived'，否则图会骗人。
type NodeProvenance =
  | 'workflow_phase' | 'teams_task' | 'agent_call'   // 来自 Claude Code 的原始任务
  | 'derived'                                        // SpecGraph 派生的更细节点

type NodeStatus =                       // 与前端报告 §3.3 一致
  | 'pending' | 'running' | 'completed' | 'verified'
  | 'needs_rework' | 'needs_recheck' | 'blocked' | 'skipped' | 'deprecated'

type EdgeType =                         // 与 PRD §10.3 一致
  | 'belongs_to' | 'depends_on' | 'sequence_next' | 'parallel_with'
  | 'affects' | 'conflicts_with' | 'verified_by' | 'summarized_by'

type Severity = 'info' | 'risk' | 'critical_gap' | 'blocker'   // PRD §4.5

type GateVerdict = 'pass' | 'review_required' | 'needs_rework' | 'blocked'

type GateKind =
  | 'atomic_node' | 'related_node' | 'parent_goal'   // 事后/旁路
  | 'inline_consistency'                             // 环路内（仅可中断）
```

### 4.2 Run（多智能体任务运行）

```ts
interface Run {
  runId: string
  projectId: string
  source: SourceKind
  runMode: RunMode
  rootIntentId: string        // 指向 Root Intent 节点
  graphId: string
  graphVersion: number        // 单调递增
  status: 'active' | 'completed' | 'interrupted'
  startedAt: string           // ISO；由后端写入
  endedAt?: string
}
```

### 4.3 ExecutionEvent（执行事件，主数据源）

> 由 Source Adapter 归一化产出；带单调递增 `eventId` 供前端增量同步。判别联合（discriminated union）。

```ts
interface BaseEvent {
  eventId: string             // 全局单调递增
  runId: string
  ts: string                  // ISO
  raw?: unknown               // 保留原始 payload 作证据
}

type ExecutionEvent = BaseEvent & (
  | { type: 'phase_started'; phaseId: string; title: string }
  | { type: 'phase_ended'; phaseId: string }
  | { type: 'subagent_started'; taskId: string; phaseId?: string; prompt: string; agentName?: string }
  | { type: 'subagent_finished'; taskId: string; result: string; ok: boolean }
  | { type: 'tool_called'; taskId?: string; tool: string; args: unknown }
  | { type: 'file_changed'; taskId?: string; path: string; changeKind: 'add'|'modify'|'delete' }
  | { type: 'test_run'; taskId?: string; command: string; passed: boolean; log: string }
  | { type: 'structure_changed'; op: 'add'|'deprecate'|'adjust'; taskId: string; reason?: string }  // 主智能体改结构
  | { type: 'run_summary'; summary: string }
)
```

### 4.4 节点（SpecGraphNode）

```ts
interface NodeBase {
  id: string
  type: NodeType
  runId: string
  status: NodeStatus
  label: string
  position?: { x: number; y: number }   // 用户布局；可空
  provenance: NodeProvenance             // 来源：原始任务 vs SpecGraph 派生
  createdByEventId: string
  replacedBy?: string[]                  // 拆分/替换链，保可追踪
}

interface AtomicTaskNode extends NodeBase {
  type: 'atomic_task'
  phaseId: string
  sourcePrompt: string
  goal?: string
  scope?: string[]                       // 功能范围 / 允许修改文件
  acceptance?: AcceptanceCriterion[]     // 验收标准
  result?: string
  evidenceIds: string[]
  gateReportIds: string[]
  experienceId?: string
  contract?: NodeContract                // converge：node contract（可选）
  scopeBoundary?: ScopeBoundary          // converge：边界断言（可选）
}

interface PhaseNode extends NodeBase { type: 'phase'; atomicTaskIds: string[] }
interface RootIntentNode extends NodeBase { type: 'root_intent'; summary: string; nonGoals?: string[]; successCriteria?: string[] }
interface EvidenceNode extends NodeBase { type: 'evidence'; kind: 'result'|'diff'|'test_log'|'command'|'manual'; payload: string }
interface GateReportNode extends NodeBase { type: 'gate_report'; reportId: string }
interface ExperienceNode extends NodeBase { type: 'experience'; summaryId: string }

type SpecGraphNode = AtomicTaskNode | PhaseNode | RootIntentNode | EvidenceNode | GateReportNode | ExperienceNode

interface AcceptanceCriterion { id: string; text: string; priority?: 'must'|'should'; evidenceIds: string[] }
interface ScopeBoundary { allowPaths: string[]; denyPaths: string[]; interfaceConstraints?: string[] }
interface NodeContract { deliverables: string[]; assertions: string[]; verifyBy: string[] }
```

### 4.5 边（SpecGraphEdge）

```ts
interface SpecGraphEdge {
  id: string
  type: EdgeType
  source: string      // nodeId
  target: string      // nodeId
  note?: string
}
```

### 4.6 图快照与增量（与前端报告对齐并扩展）

```ts
interface GraphSnapshot {
  projectId: string
  runId: string
  graphId: string
  graphVersion: number
  rootIntentId: string
  nodes: SpecGraphNode[]
  edges: SpecGraphEdge[]
  layout: Record<string, { x: number; y: number }>
  generatedAt: string
}

type GraphPatch = { eventId: string; graphVersion: number } & (
  | { type: 'node_added'; node: SpecGraphNode }
  | { type: 'node_updated'; nodeId: string; changes: Partial<SpecGraphNode> }
  | { type: 'node_deprecated'; nodeId: string; reason: string }
  | { type: 'edge_added'; edge: SpecGraphEdge }
  | { type: 'edge_removed'; edgeId: string }
  | { type: 'evidence_added'; nodeId: string; evidenceId: string }
  | { type: 'gate_completed'; nodeId: string; gateReportId: string; verdict: GateVerdict }
  // —— 以下为可中断 HITL 扩展 ——
  | { type: 'run_interrupted'; by: 'user' | 'gate'; reason?: string }
  | { type: 'inline_check_started'; nodeId: string }
  | { type: 'inline_check_result'; nodeId: string; consistent: boolean; findings: GateFinding[] }
  | { type: 'feedback_sent'; nodeId: string; diff: string; suggestion: string }
)
```

### 4.7 Gate 结果与经验

```ts
interface GateFinding {
  severity: Severity
  finding: string
  evidence?: string
  affectedNodeIds: string[]
  suggestion?: string
  blocking: boolean          // 区分 blocking issue 与 suggestion
}

interface GateReport {
  reportId: string
  runId: string
  kind: GateKind
  targetNodeIds: string[]
  verdict: GateVerdict
  passed: string[]
  findings: GateFinding[]
  attempt: number            // Attempt Log：第几轮
  createdAt: string
}

// 经验沉淀 = 给「编排者（执行主智能体）」的方法论，不是代码细节。
// 重点记录：我们具体改进了什么、提示词该怎么写更优。
interface ExperienceSummary {
  summaryId: string
  nodeId: string
  // ① 处理原则与方法
  principle: string            // 处理这类问题应遵循的原则
  addedConstraints: string[]   // 具体加了哪些关键词 / 约束条件
  // ② 原因分析
  problemSource: string        // 问题的来源与具体表现
  conclusion: string           // 分析后得出的结论
  reusableTo?: string          // 适用于哪类后续任务 / 可跨项目复用
}
```

> 说明：旧版 `done/keyFiles/testEvidence` 是「代码细节」，方向错了——经验给的是编排者下次**怎么把活派得更好、提示词怎么写**的方法论。代码细节本就在节点的证据里，不必在经验里重复。

> 实现补充（`@specgraph/shared`，与本节同步）：
> - `EventCore` = `ExecutionEvent` 去掉 `BaseEvent`（eventId/runId/ts）后的语义部分；Source Adapter 产出 `EventCore[]`，后端补身份。
> - `DistributiveOmit<T,K>` 与 `GraphPatchCore` = 分配式去掉 `eventId/graphVersion` 的 Patch 核心（引擎内部用；普通 `Omit` 会把判别联合塌成公共字段）。

---

## 5. Source Adapter 接口

> 抽象层不绑死任何机制；新增一种来源 = 实现一个 Adapter，不改核心（PRD §7.2）。

```ts
interface SourceAdapter {
  kind: SourceKind
  runMode: RunMode

  /** 把原始 hook/来源 payload 归一化为标准事件（0..n 条） */
  // 实现返回 EventCore[]（不含 eventId/runId/ts），由后端补齐为 ExecutionEvent
  normalize(raw: unknown): EventCore[]

  /** 仅可中断来源实现：在某个步骤边界请求裁决 */
  supportsHitl: boolean
  toHitlDecision?(verdict: InlineVerdict): HookDecision
}

interface InlineVerdict { consistent: boolean; findings: GateFinding[]; suggestion?: string }
type HookDecision =
  | { action: 'allow' }
  | { action: 'block'; reason: string }   // reason 会回传主智能体
```

### 5.1 `/goal` 适配器（首个落地，可中断）

- `runMode = 'interruptible'`，`supportsHitl = true`。
- **观察**：`/goal` 编排出的子任务经由 Claude Code 的子智能体/工具事件可见，`normalize` 把它们映射为 `subagent_started/finished`、`tool_called`、`file_changed` 等。
- **HITL**：在子任务边界（见 §6.2）请求内联一致性检测；不一致时 `toHitlDecision` 返回 `block + 差异点`，反馈进主智能体。
- ⚠️ `/goal` 的内部事件形态需 spike 验证（见 §11）。

### 5.2 Claude Workflow 适配器（不可中断，只观察）

- `runMode = 'non_interruptible'`，`supportsHitl = false`。
- 只 `normalize` 观察事件；不暴露任何打断/反馈接入点。HITL 相关功能在前端对该 Run 自动隐藏。

---

## 6. 事件捕获与 hook 接入方案

### 6.1 观察：Claude Code hooks → Bridge → 后端

在 `settings.json` 注册 hook，命中后由 Bridge 把 stdin JSON `POST /ingest`。初步映射（**具体 hook 名与字段以 spike 验证为准**）：

| Claude Code hook 事件 | 归一化为 ExecutionEvent |
|---|---|
| SessionStart | 创建 Run（Root Intent 取自 `/goal` 目标） |
| PreToolUse（**Agent** 工具） | `subagent_started`（`tool_input.task` = 子任务 Prompt） |
| PostToolUse（**Agent** 工具） | `subagent_finished`（`tool_output` = 子任务结果） |
| PreToolUse / PostToolUse（其它工具） | `tool_called` / `file_changed` / `test_run` |
| SubagentStop | `subagent_finished`（兜底） |
| SubagentStart / SubagentStop | 子智能体启停（payload 仅含 `agent_id` / `agent_type`） |
| Stop / SessionEnd | `run_summary` + Run 收尾 |

> 已核实要点：① 派生子智能体的工具是 **`Agent`**（不是 Task）；② 子智能体**内部**的工具调用 / 文件改动，父级的 PostToolUse(Agent) 看不到（只看到最终结果），需依赖子智能体上下文内、带 `agent_id` 的 hook 事件——此项由 spike 实测（§11.4）。

### 6.2 HITL 注入：PreToolUse 同步阻塞 + 反馈

可中断场景下，HITL 闭环挂在 **PreToolUse hook**（子任务/关键工具调用前）：

```text
PreToolUse(Agent) 命中
   → Bridge 同步 POST /hitl/check（带当前上下文）
   → 审查编排切 scoped 上下文 → judge provider 跑内联一致性检测（订阅优先）
   → 一致：返回 { action: 'allow' }
   → 不一致：返回 { action: 'block', reason: 差异点+建议 }
   → Bridge 按 hook 协议输出该裁决；block 的 reason 进入主智能体上下文
```

- 检测频率可配置（每子任务 / 每阶段 / 关键节点；PRD §9.19）。
- 配合预算上限与振荡检测（PRD §16.5–16.6）。
- ⚠️ 该路径的**前置假设**——PreToolUse hook 能同步阻塞并把 reason 回传主智能体——是**第一号 spike 验证项**（见 §11）。若不成立，退化为「软反馈」：不阻塞，仅把差异写入下一轮提示/通知。

---

## 7. 一致性 Gate 引擎

复用 PRD §9.17 的分层思路，落到本数据模型：

| 层 | 内容 | 实现 | 触发 |
|---|---|---|---|
| L0 Schema Gate | 字段完整性（Prompt/目标/Result/Evidence/Contract） | 确定性校验 | 节点状态流转时 |
| L1 Signal Gate | 测试失败、证据缺失、越界修改、文件冲突、依赖未满足 | 确定性规则（读事件/diff/状态） | 事后 + 内联 |
| L2 Semantic Gate | Prompt-Result 对齐、目标覆盖、父目标支撑、边界合理性 | Judge provider（订阅优先，可换） | 高风险节点 / 内联 |
| L3 Converge Gate | 对抗式复核 | Judge provider（独立上下文 Fresh Reviewer） | 关键模块/父目标缺口 |

- 事后三类 Gate（atomic_node / related_node / parent_goal）产出 `GateReport`，作为节点标注叠加，**不直接改图**（图改动只走事件→Patch）。
- 低成本信号优先（L0/L1）；只有需要语义判断时才升 L2/L3，受预算约束。

### 7.1 审查编排与 scoped 审查子智能体（核心）

> **审查侧没有「持全图的 LLM 主智能体」**——那会把整张图塞进一个窗口，违背本产品「减上下文冗余」的初衷。改为：确定性编排 + 扁平 scoped 审查子智能体。

- **审查编排（确定性 · 非 LLM）**：读图、为每个检查切出 **scoped 上下文**、派发给审查子智能体、聚合裁决成反馈。切片/聚合是机械活，用代码，**不占 LLM 窗口**。
- **三类 scoped 审查子智能体**（各自只看一小片）：

| 审查子智能体 | scoped 上下文 | GateKind |
|---|---|---|
| 单节点审查 | 1 个节点（prompt + result + 验收） | `atomic_node` |
| 关联审查 | 该节点 + 直接邻居（依赖/并行/影响） | `related_node` |
| 父目标审查 | 父节点 + 各子节点摘要 | `parent_goal` |

- **产物只回执行主智能体**（聚合后的反馈很小），不直接喂执行子智能体。

### 7.2 JudgeProvider 抽象（判官怎么调 · 可换 · 订阅优先）

> 把「具体怎么调模型」从 Gate 解耦。Gate 只认接口，provider 随便换；**默认走订阅、不用 API key**。

```ts
interface JudgePrompt { system: string; user: string }   // 由编排把 scoped 上下文渲染成
interface JudgeProvider {
  name: string
  judge(prompt: JudgePrompt): Promise<InlineVerdict | null>  // 失败返回 null → fail-open
}
```

| Provider | 机制 | 主要用途 |
|---|---|---|
| `SubagentProvider` | `.claude/agents/` 原生子智能体（订阅） | 单节点审查（不需要全图） |
| `ClaudeCliProvider` | `claude -p`（订阅，可 `--model` 指弱模型） | 关联 / 父目标审查 |
| `AnthropicProvider` | `@anthropic-ai/sdk`（API） | 已接，备选 / 可换别家 |

> 实现现状：L0/L1（确定性）+ 事后 Atomic/Parent Gate + 报告已落地。**①②③ 核心一致性层已落地**（28 单测）：① `JudgeProvider` 抽象（`makeJudgeProvider` 统一 transport→解析→fail-open；`anthropicProvider`/`claudeCliProvider`/`subagentProvider` + `pickProvider` 订阅优先）；② 审查编排（`reviewNode`/`runReview`/`planReview`，只标注不改图，无持全图主）；③ 三类 scoped 装配 + 渲染（`assembleScope`/`renderPrompt`：单节点 / 关联 1 跳 / 父目标父+直接子）。**剩**：把 `runReview` 接进 store/HITL 通路并 SSE 推前端；CLI/subagent 真实 transport live 验证（M4）。

---

## 8. 图引擎与同步

- **派生**：事件流 → 节点/边。`subagent_started` 建/更 AtomicTaskNode；`file_changed`/`test_run` 挂 Evidence；`gate_completed` 写状态标注；`structure_changed` 触发增删。
- **Patch 优先**：每个事件产出 0..n 个 `GraphPatch`，`graphVersion` 单调递增。前端按 `eventId` 顺序应用，不全量重建。
- **同步规则**：被替换/废弃节点保留 `replacedBy`，默认 `deprecated` 而非物理删除（PRD §9.22）。用户拖拽/查看时只局部更新并高亮，不强制重排。
- **一致性兜底**：`graphVersion` 不连续 → 前端回退拉取整张 `GraphSnapshot`。

---

## 9. API 与 SSE 契约

> 形式化前端报告 §8/§10 的草图。本地回环，单用户，无鉴权。

### 9.1 REST

```http
GET  /health                                   # 探活（CLI / SessionStart 用）
GET  /api/projects/:projectId/config           # 读运行中检查开关 { inlineCheckEnabled }
POST /api/projects/:projectId/config           # 写运行中检查开关（前端控制）
POST /ingest                                  # Hook Bridge 上报原始事件
POST /hitl/check                               # 内联一致性裁决（开关开才调判官，否则纯观察放行）
GET  /api/projects/:projectId/runs             # Run 列表
GET  /api/projects/:projectId/graph?runId=     # GraphSnapshot
GET  /api/projects/:projectId/nodes/:nodeId    # 节点详情：{ node, evidence[], gateReports[], experience? }
PATCH /api/projects/:projectId/graph-layout    # 保存节点位置
POST /api/projects/:projectId/runs/:runId/interrupt   # 人工强制打断
POST /api/projects/:projectId/nodes/:nodeId/verify?runId=  # 经验写回：Gate 通过则 verified + 生成经验摘要
POST /api/projects/:projectId/review?runId=    # 事后多范围审查（atomic/related/parent，scoped 派发判官）→ { reports[] }，结论经 SSE 推回
GET  /api/projects/:projectId/report?runId=    # Workflow Consistency Report
```

> 节点详情 `gateReports` = 该节点被各 scope 审查/Gate 产出的 `GateReport[]`（含 verdict + findings + suggestion）；事后审查由 `POST …/review` 触发。

### 9.2 SSE

```http
GET /api/projects/:projectId/events/stream?runId=
```

推送的 `data` 即 §4.6 的 `GraphPatch`（含 HITL 扩展事件：`run_interrupted` / `inline_check_started` / `inline_check_result` / `feedback_sent`；以及审查/Gate 结论 `gate_completed`）。降级回退为轮询 `GET …/events?after=eventId`（前端报告 §8.2）。

---

## 10. 持久化（SQLite）

单文件，表草图：

> 实现现状：已用 **`node:sqlite`（Node 内置，零依赖、免原生编译）** 落地。**只持久化事实源 + 不可由事件派生的状态**，其余重启时重放重建：

| 表 | 关键列 | 说明 |
|---|---|---|
| `runs` | runId, projectId, source, runMode, status, rootSummary, startedAt, endedAt | Run 元数据 |
| `events` | seq(自增), runId, core(EventCore JSON), ts | **事实源**（append-only） |
| `experiences` | summaryId, runId, nodeId, payload(JSON) | 经验摘要（不可由事件派生） |
| `layout` | runId, nodeId, x, y | 用户拖拽位置 |

- `nodes` / `edges` / `gate_reports` **不落盘**：节点、边、verified 状态由重放 `events` + 叠加 `experiences` 重建，Gate 报告按需计算。
- 重启流程：`loadRuns` → 逐 Run 重放 `events`（不广播/不再落盘）→ `verifyNode(经验)` 重建 verified → 应用 `layout`。
- 持久化经 `Db` 接口注入 `Store`；不注入则纯内存（测试默认）。

---

## 11. 待验证假设与开放问题（spike 对象）

> 这些直接决定地基是否成立，建议下一步 spike 优先验证：

1. **【最高优先】HITL 阻塞+反馈在 `/goal` 真实执行中是否生效**。文档层面已确认机制存在——PreToolUse hook 可输出 `hookSpecificOutput.permissionDecision: "deny"` + `permissionDecisionReason` + `additionalContext` 来阻塞并把理由回传主智能体；spike 验证其在 `/goal` 派生子智能体时确实触发并被主智能体采纳。不成立 → 退化为软反馈（§6.2）。
2. **`/goal` 的执行是否经标准 hook / Agent 工具事件可见**：PreToolUse(Agent).`tool_input.task` 取子任务 Prompt、PostToolUse(Agent).`tool_output` 取结果（§5.1）。
3. **hook 触发频率与延迟**是否可接受（内联检测会加一次 LLM 往返）。
4. `/goal` 是否真的可在步骤之间暂停等待外部裁决（可中断性的实证）。
5. 子任务边界的准确识别（PreToolUse(Agent) 是否就是「步骤之间」的正确切点）。

### spike 验收（建议）

用一段抛弃代码跑通最小闭环即可结题：**`/goal` 跑一个含 2–3 个子任务的任务 → Bridge 抓到事件 → 后端建图 → 前端 SSE 实时显示节点出现/状态变化 → 在一个子任务前由内联检测返回 block，观察主智能体是否收到反馈。** 跑通则地基成立，回填本文档细节；跑不通则据 §11.1 的退化路径调整 HITL 设计。

---

## 12. 与 PRD / 前端报告的对应关系

| 本文档 | 对应上游 |
|---|---|
| §4 数据模型 | PRD §7 核心概念、§10 图结构；前端报告 §6 类型 |
| §5 Source Adapter | PRD §7.2、§9「来源接入」、§9.18 Run Mode |
| §6 事件捕获 + HITL | PRD §9「运行模式与可中断场景 HITL」、§8.7 |
| §7 Gate 引擎 | PRD §9「一致性 Gate」、§9.17 converge 增强 |
| §8 图引擎与同步 | PRD §9.22、§8.8 图同步流程 |
| §9 API/SSE | 前端报告 §8、§10 |
| §10 持久化 | PRD §4.5「状态持久化」 |

---

## 13. 下一步

1. 按 §11 跑 spike，验证地基（尤其 §11.1）。
2. spike 通过后：回填本文档 → 写 **MVP 执行计划 / 任务拆解**（把 PRD §15 + 前端 §13 的验收点折进去，按模块 TDD）。
3. 把 §4 数据契约落成共享 TS 包，作为前后端开工的第一块代码。
