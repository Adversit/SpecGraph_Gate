# SpecGraph Gate 系统图解

> 版本：v0.3（自顶向下 · 按功能需求 · 放大字号重写）
> 上游：PRD v0.4（§8 流程、§9 功能需求）、技术架构 v0.1、前端选型报告。
> 范围：反映**已实现的 MVP** + **已商定的判官分工**。

## 文档导航（自顶向下四层）

| 层 | 看什么 | 粒度 |
|---|---|---|
| **L0 系统上下文** | 系统边界：谁用、和谁交互 | 一张图 |
| **L1 功能模块全景** | 系统由哪 6 个功能模块 + 2 个支撑组成，怎么串 | 一张图 + 需求映射 |
| **L2 模块下钻** | 每个模块：对应需求 → 输入 → 处理 → 输出 → 内部图 | 每模块一节 |
| **L3 关键流程** | 跨模块的动态时序 | 时序图 |
| **L4 现状对照** | 实现到哪了 | 表 |

每张图只讲**一个主题**，不堆箭头。

---

# 整体架构图（一图鸟瞰）

> 先用这张总图把握全貌，再按 L0–L4 逐层下钻。**节点上标了用什么技术/工具**，**边上标了用什么机制/协议连接**。粗箭头＝主数据流，虚线＝控制/反馈。`（已接）`＝已实现，`（规划）`＝待开工。

```mermaid
%%{init: {"themeVariables": {"fontSize": "20px"}}}%%
flowchart TB
  USER["用户 · 浏览器"]
  subgraph CCX["Claude Code（外部）"]
    CC["主智能体 + 子智能体<br/>workflow / teams / goal"]
  end
  BR["Hook Bridge<br/>bridge/hook.mjs · Node 脚本"]

  subgraph SRV["后端 Server · TypeScript"]
    ADP["A 来源接入<br/>Source Adapter"]
    ENG["B 任务图生成<br/>GraphEngine"]
    EVD["C 证据与验收"]
    GATE["D 一致性 Gate<br/>确定性规则 + JudgeProvider 接口"]
    REP["F 报告 + 经验"]
    HTTP["Fastify · REST + SSE"]
    DB[("node:sqlite<br/>events / experiences / layout")]
    ADP --> ENG --> EVD --> GATE --> REP
    ENG --> DB
    ENG --> HTTP
    REP --> HTTP
  end

  subgraph PROV["法官 provider（JudgeProvider 实现）"]
    SUB["原生 subagent<br/>.claude/agents（规划）"]
    CLI["claude CLI · claude -p（规划）"]
    API["Anthropic · @anthropic-ai/sdk（已接）"]
  end

  subgraph WEBX["前端 · Vite + React"]
    WEB["React Flow @xyflow/react<br/>Zustand · TanStack Query"]
  end

  CC ==>|"hooks（stdin JSON）"| BR
  BR ==>|"HTTP POST /ingest · /hitl/check"| ADP
  GATE ==>|"HTTPS"| API
  GATE ==>|"子进程 subprocess"| CLI
  GATE -.->|"规划"| SUB
  BR -.->|"deny（permissionDecision JSON）"| CC
  HTTP ==>|"SSE（EventSource）"| WEB
  HTTP ==>|"REST（fetch）"| WEB
  WEB -.->|"REST：打断 / 验证 / 布局"| HTTP
  USER ==>|"浏览器"| WEB
```

---

# 智能体结构（执行侧 / 审查侧）★修订 · 待 review

> 明确标出**两侧各自的主/子智能体**，并把「确定性基础设施（非智能体）」单独拎开。两侧、各两层，**无子子智能体**。

**执行侧 · Claude Code（被观察）**
- **【主】执行主智能体（编排者）**：持目的 + 全局上下文，派活、读结果、决策。
- **【子】执行子智能体 ×N**：各干一个聚焦子任务，互相隔离。

**SpecGraph 确定性层（非智能体 · 不调 LLM）**
- 图 + 持久化（GraphEngine / Store / node:sqlite）：事实源。
- **审查编排 + 聚合**：读图、为每个检查**装配 scoped 上下文**、派发给审查子智能体、收口聚合成反馈。切片/聚合是机械活，用代码，**不占 LLM 窗口**。

**审查子智能体（全是「子」· 各自 scoped · 无 LLM 主）**
- **单节点审查**：ctx ＝ 1 个节点（prompt + result + 验收）。
- **关联审查**：ctx ＝ 该节点 + **直接邻居**（依赖/并行/影响的少数节点），不是全图。
- **父目标审查**：ctx ＝ 父节点 + 其**子节点摘要**，不是全图。

**为什么不设「持全图的审查主智能体」**
- 那会把整张图塞进一个 LLM 窗口，**正好违背本产品「减上下文冗余」的初衷**。
- 改为：图留在确定性层，代码按需切出小片 scoped 上下文喂给各审查子智能体；每个子只看自己那一片，窗口处处可控。聚合后的反馈很小，才回执行主智能体。

```mermaid
%%{init: {"themeVariables": {"fontSize": "18px"}}}%%
flowchart TB
  USER["用户：目的 / 需求"]

  subgraph EXEC["执行侧 · Claude Code（被观察）"]
    EMAIN["【主】执行主智能体（编排者）"]
    ESUB1["【子】执行子智能体 #1"]
    ESUB2["【子】执行子智能体 #2 … #N"]
    EMAIN -->|"聚焦 prompt"| ESUB1
    EMAIN -->|"聚焦 prompt"| ESUB2
    ESUB1 -->|"结果"| EMAIN
    ESUB2 -->|"结果"| EMAIN
  end

  subgraph INFRA["SpecGraph 确定性层（非智能体 · 不调 LLM）"]
    GRAPH["图 + 持久化<br/>GraphEngine / Store / node:sqlite"]
    ORCH["审查编排 + 聚合<br/>装配 scoped 上下文 · 派发 · 收口"]
    GRAPH --> ORCH
  end

  subgraph REVIEW["审查子智能体（全是子 · 各自 scoped · 无 LLM 主）"]
    RA["单节点审查<br/>ctx = 1 个节点"]
    RR["关联审查<br/>ctx = 节点 + 直接邻居"]
    RP["父目标审查<br/>ctx = 父 + 子摘要"]
  end

  USER -->|"目的"| EMAIN
  EMAIN -.->|"主智能体事件 hooks"| GRAPH
  ESUB1 -.->|"子智能体副作用 hooks"| GRAPH
  ESUB2 -.-> GRAPH
  ORCH -->|"scoped ctx"| RA
  ORCH -->|"scoped ctx"| RR
  ORCH -->|"scoped ctx"| RP
  RA -->|"裁决"| ORCH
  RR -->|"裁决"| ORCH
  RP -->|"裁决"| ORCH
  ORCH ==>|"聚合反馈（小）· 只回执行主"| EMAIN
```

> 推论①：经验沉淀是「给编排者（主智能体）的方法论」，不是代码细节，格式应为 ① 处理原则与方法（原则 + 加了哪些关键词/约束）② 原因分析（问题来源/表现 + 结论）。当前 `ExperienceSummary` 的 done/keyFiles 是代码细节，待改。
>
> 推论②：节点需带 `provenance` 来源标记（`workflow_phase` / `teams_task` / `agent_call` / `derived`），前端按来源着色——区分「来自 Claude Code 的原始任务」与「SpecGraph 派生的原子节点」。红线：不凭空捏造拆解，派生节点必须标 `derived`，否则图会骗人。更新节点/前端图时落地。

---

# L0 · 系统上下文

边界：Claude Code 负责编排执行；SpecGraph Gate 是**增强层**，只观察、校验、出图，**不接管编排**。

```mermaid
%%{init: {"themeVariables": {"fontSize": "24px"}}}%%
flowchart LR
  USER["用户<br/>开发者 / 审查者"]
  subgraph EXT["Claude Code（外部 · 负责编排）"]
    MA["主智能体 + 子智能体<br/>workflow / teams / goal"]
  end
  SYS["SpecGraph Gate<br/>观察 · 一致性校验 · 可视化"]

  MA -->|"执行事件 hooks"| SYS
  SYS -->|"可中断场景 一致性反馈"| MA
  USER -->|"接入 Run · 强制打断 · 验证"| SYS
  SYS -->|"实时任务图 · 一致性报告"| USER
```

---

# L1 · 功能模块全景

系统 = **6 个功能模块**（直接对齐 PRD §9 六组功能需求）+ **2 个支撑**。主数据流横向串联，HITL 贯穿，持久化/前端在底层支撑。

## 模块 ↔ 需求映射

| 模块 | 职责 | 对应需求 |
|---|---|---|
| **A 来源接入与运行模式** | 接入执行、归一化事件、判可中断性 | §9 来源接入 / 9.18 Run Mode |
| **B 任务图生成与可视化** | 事件→图→增量推前端 | §9 任务图生成与可视化 |
| **C 证据与验收** | 绑定结果/diff/测试、映射验收 | §9 证据与验收 |
| **D 一致性 Gate（含法官）** | 确定性规则 + 语义判官 | §9 一致性 Gate / 9.20 内联 |
| **E 可中断 HITL** | 执行中拦截、反馈、打断 | §9 运行模式与 HITL |
| **F 报告与经验沉淀** | 聚合报告、经验写回 | §9 报告与经验 |
| 支撑 · 持久化 | 事实源落盘、重启重放 | 架构 §10 |
| 支撑 · 前端 | 实时图、详情、控件 | 前端报告 |

## 全景图

```mermaid
%%{init: {"themeVariables": {"fontSize": "24px"}}}%%
flowchart LR
  A["A 来源接入<br/>+ 运行模式"] --> B["B 任务图生成<br/>+ 可视化"]
  B --> C["C 证据与验收"]
  C --> D["D 一致性 Gate<br/>含法官"]
  D --> F["F 报告与<br/>经验沉淀"]
  E["E 可中断 HITL"] -.->|"贯穿"| A
  E -.->|"贯穿"| D
  B --> UI["支撑 · 前端"]
  D --> UI
  B --> PS["支撑 · 持久化"]
```

---

# L2 · 模块下钻

每节统一格式：**对应需求 → 输入 → 处理 → 输出 → 内部图**。

## A · 来源接入与运行模式

- **对应需求**：§9 来源接入、§9.18 Run Mode
- **输入**：Claude Code hooks payload
- **处理**：Bridge 转发 → Adapter 按来源归一化、声明 Run Mode
- **输出**：统一 `ExecutionEvent` + `RunMode`（可中断 / 不可中断）

```mermaid
%%{init: {"themeVariables": {"fontSize": "24px"}}}%%
flowchart LR
  HK["hooks payload"] --> BR["Hook Bridge"]
  BR --> ADP["Source Adapter<br/>goal / workflow / generic"]
  ADP --> EV["统一 ExecutionEvent"]
  ADP --> M{"Run Mode"}
  M -->|可中断| I1["goal：开放 HITL"]
  M -->|不可中断| I2["workflow：只观察"]
```

## B · 任务图生成与可视化

- **对应需求**：§9 任务图生成与可视化
- **输入**：`ExecutionEvent` 流
- **处理**：`GraphEngine.apply` 归约为节点/边，产出增量 Patch（`graphVersion++`）
- **输出**：`GraphSnapshot` + `GraphPatch` → SSE → 前端局部更新

```mermaid
%%{init: {"themeVariables": {"fontSize": "24px"}}}%%
flowchart LR
  EV["ExecutionEvent"] --> ENG["GraphEngine.apply"]
  ENG --> ND["节点 / 边<br/>Phase · AtomicTask"]
  ENG --> PT["GraphPatch<br/>graphVersion++"]
  PT --> SSE["SSE 推送"] --> UI["React Flow 局部更新 + 高亮"]
```

## C · 证据与验收

- **对应需求**：§9 证据与验收
- **输入**：执行结果、代码变更 diff、测试日志
- **处理**：绑定到对应 AtomicTask 节点；映射到验收标准
- **输出**：节点上的 `evidenceIds`（result · diff · test_log）+ 验收覆盖情况

```mermaid
%%{init: {"themeVariables": {"fontSize": "24px"}}}%%
flowchart LR
  R["执行结果"] --> BIND["绑定到节点"]
  DF["代码变更 diff"] --> BIND
  TL["测试日志"] --> BIND
  BIND --> NODE["AtomicTask 节点<br/>evidenceIds[]"]
  NODE --> AC["验收标准覆盖检查"]
```

## D · 一致性 Gate（含法官落位）

- **对应需求**：§9 一致性 Gate、§9.20 内联检测
- **输入**：节点 + 证据 + 图上下文
- **处理**：先跑**确定性规则 L0/L1**；命中风险才升**语义判官 L2（法官）**，并按范围分工
- **输出**：`GateReport` / `InlineVerdict` + 节点状态流转

```mermaid
%%{init: {"themeVariables": {"fontSize": "24px"}}}%%
flowchart TB
  IN["节点 + 证据 + 图上下文"] --> DET["确定性 L0/L1<br/>测试 · 证据 · 越界 · 字段"]
  DET -->|命中风险升级| SEM["语义判官 L2（法官）"]
  SEM --> A["Atomic 单节点<br/>满足本节点目的?"]
  SEM --> R["Related 关联<br/>影响相邻 / 上游?"]
  SEM --> P["Parent 父目标<br/>子节点撑住父目标?"]
  A --> SUB["原生 subagent<br/>订阅 · 单节点 · 不需要全图"]
  R --> SRV["server provider<br/>持有整张图"]
  P --> SRV
  SUB -.->|"单节点结论"| SRV
```

> 分工依据：单节点检查只要「本节点目的 + 结果 + 验收标准」，不必给全图 → 可走订阅的原生 subagent；关联/父目标要在图上推理 → 交给持有全图的 server。subagent 给点，server 连线往上推。

## E · 可中断 HITL

- **对应需求**：§9 运行模式与可中断场景 HITL
- **输入**：可中断来源在子任务边界（`PreToolUse(Agent)`）；或用户强制打断
- **处理**：内联判官裁决；或人工中断
- **输出**：`allow` / `block + 差异·建议` → 主智能体；控制 Patch → 前端

```mermaid
%%{init: {"themeVariables": {"fontSize": "24px"}}}%%
flowchart LR
  PRE["子任务跑前<br/>PreToolUse(Agent)"] --> CHK["内联判官"]
  CHK -->|一致| AL["放行"]
  CHK -->|不一致| BL["阻塞 + 差异 / 建议"]
  BL --> MA["回主智能体调整"]
  USER["用户"] -->|强制打断| INT["中断 Run"]
```

## F · 报告与经验沉淀

- **对应需求**：§9 报告与经验
- **输入**：图 + 各 Gate 结论 + verified 节点
- **处理**：聚合一致性报告；verified 节点生成经验摘要并回写绑定
- **输出**：`ConsistencyReport`（整体结论 + 风险/缺测试节点）+ `Experience`（绑定节点，后续可读）

```mermaid
%%{init: {"themeVariables": {"fontSize": "24px"}}}%%
flowchart LR
  G["各 Gate 结论"] --> RP["一致性报告<br/>整体结论 + 风险节点"]
  V["节点 verified"] --> EX["生成经验摘要"]
  EX --> WB["回写绑定到节点"]
  WB --> NEXT["后续节点可读"]
```

## 支撑 · 持久化

- **对应需求**：架构 §10
- **输入**：事件、经验、布局、Run 元数据
- **处理**：落 `node:sqlite`；重启时**重放 events + 叠加 experiences/layout** 重建内存图
- **输出**：重建后的内存图（节点/边/verified 状态都不落盘，全靠重放派生）

```mermaid
%%{init: {"themeVariables": {"fontSize": "20px"}}}%%
erDiagram
  runs ||--o{ events : "事实源"
  runs ||--o{ experiences : "经验"
  runs ||--o{ layout : "位置"
  runs { text runId PK }
  events { int seq PK }
  experiences { text summaryId PK }
  layout { text nodeId }
```

## 支撑 · 前端（四区布局）

- **对应需求**：前端选型报告 §5
- **输入**：`GraphSnapshot`（初始）+ `GraphPatch`（SSE 增量）
- **输出**：实时任务图 + 节点详情 + HITL 控件

```text
┌─────────────────────────────────────────────────────────┐
│ Top Bar：Run 选择 / Run Mode 徽章 / 强制打断 / 刷新        │
├────────────────────────────────────────┬────────────────┤
│   中间画布（React Flow）                 │ 右侧详情         │
│   节点按状态着色 · 变更高亮               │ Prompt / Result │
│   MiniMap · 缩放 · 拖拽                   │ 证据 · Gate     │
│                                         │ 经验 · [验证]    │
├────────────────────────────────────────┴────────────────┤
│ 底部：执行事件 + HITL 流（打断 / 检测 / 反馈差异）        │
└─────────────────────────────────────────────────────────┘
```

---

# L3 · 关键端到端流程

## 流程① 观察出图（所有场景）

```mermaid
%%{init: {"themeVariables": {"fontSize": "22px"}, "sequence": {"actorFontSize": 22, "messageFontSize": 20, "noteFontSize": 18}}}%%
sequenceDiagram
  autonumber
  participant CC as Claude Code
  participant BR as Bridge
  participant ST as Store
  participant GE as GraphEngine
  participant UI as 前端
  CC->>BR: hook 事件
  BR->>ST: POST /ingest
  ST->>GE: apply(event)
  GE-->>ST: GraphPatch（graphVersion++）
  ST-->>UI: SSE 推送 Patch
  UI->>UI: 局部更新 + 高亮
```

## 流程② 内联预检（执行前 · 仅可中断 · 防跑偏）

> 子任务跑**之前**拦一道：判它该不该跑。箭头上标的是 agent 间传的内容。

```mermaid
%%{init: {"themeVariables": {"fontSize": "18px"}, "sequence": {"actorFontSize": 19, "messageFontSize": 18, "noteFontSize": 16}}}%%
sequenceDiagram
  autonumber
  participant EM as 执行主智能体
  participant BR as Bridge
  participant OR as 审查编排
  participant A1 as 单节点审查

  EM->>BR: PreToolUse(Agent)：即将跑的子任务 prompt
  BR->>OR: POST /hitl/check（raw）
  OR->>OR: 建子任务节点(pending) + 切 scoped ctx
  OR->>A1: 传 {根目的, 子任务prompt, 兄弟节点摘要}
  A1-->>OR: 裁决 {一致?, 差异点, 建议}
  alt 一致
    OR-->>BR: allow
    BR-->>EM: 放行，子任务开跑
  else 不一致
    OR-->>BR: block + 差异点/建议
    BR-->>EM: deny（permissionDecision）→ 主智能体调整后重试
  end
```

## 流程③ 执行后多范围审查（★核心：编排与通讯）

> 结果出来后，**确定性编排切 scoped 上下文**，分别派给单节点 / 关联 / 父目标三类审查子智能体。箭头上标的就是**传给每个 agent 的具体内容**。

```mermaid
%%{init: {"themeVariables": {"fontSize": "18px"}, "sequence": {"actorFontSize": 19, "messageFontSize": 18, "noteFontSize": 16}}}%%
sequenceDiagram
  autonumber
  participant EM as 执行主智能体
  participant BR as Bridge
  participant OR as 审查编排
  participant A1 as 单节点审查
  participant AR as 关联审查
  participant AP as 父目标审查

  EM->>BR: PostToolUse(Agent)：子任务 prompt + result
  BR->>OR: POST /ingest（结果 + 证据）
  OR->>OR: 更新节点 + 跑确定性 L0/L1
  OR->>A1: 传 {本节点 prompt + result + 验收}
  A1-->>OR: 单节点裁决
  opt 有依赖 / 并行邻居
    OR->>AR: 传 {本节点 + 直接邻居摘要/接口}
    AR-->>OR: 关联裁决（冲突 / 接口不一致?）
  end
  opt 同父子节点都已完成
    OR->>AP: 传 {父目标 + 各子节点摘要}
    AP-->>OR: 父目标裁决（合起来撑住父目标?）
  end
  OR->>OR: 聚合三类裁决 → 反馈(小)
  OR-->>EM: 只回执行主：差异点 + 建议
  EM->>EM: 据反馈调整（可能改结构 → 新事件 → 回观察）
```

## 流程④ 经验沉淀（节点 verified 后）

```mermaid
%%{init: {"themeVariables": {"fontSize": "18px"}, "sequence": {"actorFontSize": 19, "messageFontSize": 18, "noteFontSize": 16}}}%%
sequenceDiagram
  autonumber
  participant OR as 审查编排
  participant EXP as 经验沉淀
  participant DB as 持久化
  participant EM as 未来执行主

  OR->>EXP: 节点 verified：传 {遇到什么问题, 怎么改的}
  EXP-->>OR: 方法论摘要 {处理原则+关键词/约束, 原因分析}
  OR->>DB: 写回绑定节点
  Note over DB,EM: 后续 / 跨项目，主智能体可读这份方法论
```

## 流程⑤ 重启重放重建

```mermaid
%%{init: {"themeVariables": {"fontSize": "22px"}, "sequence": {"actorFontSize": 22, "messageFontSize": 20, "noteFontSize": 18}}}%%
sequenceDiagram
  autonumber
  participant ST as Store.restore
  participant DB as SQLite
  participant GE as GraphEngine
  ST->>DB: loadRuns / loadEvents
  loop 每个 Run 按 seq
    ST->>GE: 重放 apply(event)（不广播）
  end
  ST->>DB: loadExperiences
  ST->>GE: verifyNode(经验) 重建 verified
  ST->>DB: loadLayout
  ST->>GE: 应用节点位置
```

## 节点状态机（贯穿 B/C/D/F）

```mermaid
%%{init: {"themeVariables": {"fontSize": "22px"}}}%%
stateDiagram-v2
  [*] --> pending
  pending --> running
  running --> completed: 有执行结果
  completed --> verified: Gate 通过 + 经验写回
  completed --> needs_rework: 测试失败 / Gate 不通过
  needs_rework --> running: 返工
  verified --> needs_recheck: 上游 verified 变化
  running --> blocked: 依赖未满足
  running --> deprecated: 被拆分 / 替换
  verified --> [*]
```

---

# L4 · 现状对照

| 模块 | 实现 | 备注 |
|---|---|---|
| A 来源接入 + 运行模式 | ✅ | 适配器 + Run Mode；56 单测 |
| B 任务图生成 + 可视化 | ✅ | 引擎 + SSE + 前端骨架 |
| C 证据与验收 | ✅ | 证据绑定（验收标准编辑待补） |
| D 一致性 Gate · 确定性 L0/L1 | ✅ | 无 LLM |
| D 一致性 Gate · 语义判官 L2 | 🔜 待改 | provider 抽象 + 单节点 subagent / 关联·父目标 server |
| E 可中断 HITL | ✅ 通路 | 内联判官现为放行桩，随 D 一起接 |
| F 报告与经验沉淀 | ✅ | 报告 + verify 写回 |
| 支撑 · 持久化 | ✅ | node:sqlite 重放重建 |
| 支撑 · 前端 | ✅ 骨架 | 视觉需人工走查 |
| Hook Bridge + /goal live | ⏳ | 需真实 Claude Code 环境验证 |
