# SpecGraph Gate 系统图解

> 版本：v0.1
> 文档类型：系统图解（mermaid + ASCII）
> 范围：反映**已实现的 MVP**（M0–M7 + 持久化），不是设计设想。
> 配套：架构与数据契约 v0.1、MVP 执行计划 v0.1。

---

## 1. 系统总览

各组件与数据流向。后端是单进程本地服务；判官按需调用 Claude API；图实时推给前端。

```mermaid
flowchart LR
  subgraph CC["Claude Code 运行环境"]
    MA["主智能体"]
    SA["子智能体 fan-out<br/>/goal · teams · Workflow"]
  end
  HK["Hooks<br/>PreToolUse · PostToolUse · Stop"]
  BR["Hook Bridge<br/>bridge/hook.mjs"]

  subgraph SRV["后端 @specgraph/server（单进程）"]
    ST["Store<br/>编排 · 广播"]
    AD["Source Adapter<br/>goal / workflow / generic"]
    GE["GraphEngine<br/>事件 → 图 → Patch"]
    GA["Gate 引擎<br/>L0/L1 + Atomic/Parent + 报告"]
    JU["AnthropicJudge<br/>内联 L2 判官"]
    DB[("SQLite<br/>node:sqlite")]
  end

  CAPI["Claude API"]
  WEB["前端 @specgraph/web<br/>React Flow"]

  MA --> SA --> HK --> BR
  BR -->|"POST /ingest · /hitl/check"| ST
  ST --> AD --> GE
  ST --> GA
  ST --> JU --> CAPI
  ST <-->|"持久化 · 重放"| DB
  ST -->|"REST + SSE"| WEB
  JU -. "deny + reason" .-> BR -. "回传主智能体" .-> MA
```

---

## 2. 三条数据通路

```text
① 观察通路（所有场景）
   执行事件 ─► Bridge ─► /ingest ─► Adapter 归一化 ─► GraphEngine ─► SSE ─► 前端出图

② HITL 通路（仅可中断，如 /goal）
   PreToolUse(Agent) ─► /hitl/check ─► 内联判官 ─┬─ 一致 ─► allow（放行）
                                                 └─ 不一致 ─► block + 差异/建议 ─► 主智能体

③ 图同步通路
   主智能体改结构 ─► 后续事件 ─► GraphEngine 增量 Patch（增/删/改）─► SSE ─► 前端
```

---

## 3. HITL 内联一致性闸门（时序）

可中断场景下，子任务运行前插入一次一致性判定；不一致则阻塞并把理由回传主智能体。

```mermaid
sequenceDiagram
  autonumber
  participant MA as 主智能体
  participant HK as PreToolUse(Agent) hook
  participant BR as Bridge
  participant ST as Store
  participant JU as AnthropicJudge
  participant API as Claude API

  MA->>HK: 即将调用 Agent 工具（子任务）
  HK->>BR: stdin: hook payload
  BR->>ST: POST /hitl/check {source: goal, raw}
  ST->>ST: ingest → 建 subagent_started 节点
  ST->>JU: check(rootIntent, 子任务, 兄弟节点)
  JU->>API: messages.create（要求 JSON 判定）
  API-->>JU: {consistent, severity, finding, suggestion}
  JU-->>ST: InlineVerdict（失败则 fail-open）
  alt 一致
    ST-->>BR: {decision: allow}
    BR-->>HK: 无输出（放行）
    HK-->>MA: 子任务继续
  else 不一致
    ST-->>BR: {decision: block, reason}
    BR-->>HK: deny + permissionDecisionReason
    HK-->>MA: 收到差异点 + 建议 → 调整
  end
```

---

## 4. 事件 → 图 → 增量 Patch 流水线

GraphEngine 把归一化事件归约为图变更，每个 Patch 携带单调递增 `graphVersion`。

```mermaid
flowchart LR
  EV["ExecutionEvent<br/>归一化事件"] --> AP["GraphEngine.apply"]
  AP --> N["节点增/改<br/>Phase · AtomicTask"]
  AP --> E["证据绑定<br/>result · diff · test_log"]
  AP --> P["GraphPatch<br/>graphVersion++"]
  P --> S["SSE 推送"] --> U["React Flow 局部更新 + 高亮"]
  P --> M["内存快照"]
  N -.-> P
  E -.-> P
```

---

## 5. 节点状态机

状态流转的关键规则：无结果不能 `completed`；无证据/测试失败不能 `verified`；废弃节点保留可追踪。

```mermaid
stateDiagram-v2
  [*] --> pending
  pending --> running
  running --> completed: 有执行结果
  completed --> verified: Gate 通过 + 经验写回
  completed --> needs_rework: 测试失败 / Gate 不通过
  needs_rework --> running: 返工
  verified --> needs_recheck: 上游 verified 节点变化
  running --> blocked: 依赖未满足 / 阻塞
  pending --> skipped
  running --> deprecated: 被拆分 / 替换
  verified --> [*]
```

---

## 6. 数据契约（核心类型关系）

内存图的节点/边骨架（对应 `@specgraph/shared`）。

```mermaid
flowchart TD
  RI["Root Intent Node"]
  P["Phase Node"]
  A1["Atomic Task Node"]
  A2["Atomic Task Node"]
  EV["Evidence<br/>result/diff/test_log"]
  EX["Experience Summary"]
  GR["Gate Report"]

  P -->|belongs_to| RI
  A1 -->|belongs_to| P
  A2 -->|belongs_to| P
  A1 -->|depends_on| A2
  A1 -. 绑定证据 .-> EV
  A1 -. verified→写回 .-> EX
  A1 -. 标注 .-> GR
```

---

## 7. 持久化与重放（SQLite）

事件是事实源；重启时重放事件 + 叠加经验/布局，重建内存图。

```mermaid
sequenceDiagram
  autonumber
  participant IDX as index.ts
  participant ST as Store.restore
  participant DB as SQLite (node:sqlite)
  participant GE as GraphEngine

  IDX->>ST: new Store({ db })
  ST->>DB: loadRuns()
  loop 每个 Run
    ST->>DB: loadEvents(runId) ORDER BY seq
    ST->>GE: 重放 apply(event)（不广播 / 不再落盘）
    ST->>DB: loadExperiences(runId)
    ST->>GE: verifyNode(经验) 重建 verified 状态
    ST->>DB: loadLayout(runId)
    ST->>GE: 应用节点位置
  end
  Note over ST,GE: 内存图 = 事件重放 + 经验 + 布局
```

### SQLite 表（ER）

```mermaid
erDiagram
  runs ||--o{ events : "事件流（事实源）"
  runs ||--o{ experiences : "经验摘要"
  runs ||--o{ layout : "节点位置"

  runs {
    text runId PK
    text source
    text runMode
    text status
    text rootSummary
  }
  events {
    int seq PK
    text runId FK
    text core "EventCore JSON"
    text ts
  }
  experiences {
    text summaryId PK
    text runId FK
    text nodeId
    text payload "ExperienceSummary JSON"
  }
  layout {
    text runId FK
    text nodeId
    real x
    real y
  }
```

---

## 8. 分层 Gate（L0–L3）

低成本确定性信号优先，只有需要语义判断才升 LLM。

```text
            成本/能力
              ▲
   L3  对抗式复核（待接）          ┃ 关键模块 / 父目标缺口
   L2  语义判官 AnthropicJudge     ┃ Prompt-Result 对齐 · 范围漂移 · 冲突   ← 已实现（内联）
   L1  确定性信号                  ┃ 测试失败 · 证据缺失 · 越界 · 状态      ← 已实现
   L0  Schema 校验                 ┃ 字段完整性（Prompt/目标/证据）        ← 已实现
              ▼
            先跑 L0/L1，命中风险再升 L2/L3（受预算约束）
```

---

## 9. 前端四区布局（ASCII）

```text
┌─────────────────────────────────────────────────────────┐
│ Top Bar：Run 选择 / Run Mode 徽章 / 强制打断 / 刷新        │
├────────────────────────────────────────┬────────────────┤
│                                         │ 右侧详情         │
│   中间画布（React Flow）                 │ Prompt / Result │
│   节点按状态着色 · 变更高亮               │ 证据 · Gate     │
│   MiniMap · 缩放 · 拖拽                   │ 经验摘要         │
│                                         │ [验证·写回经验]  │
├────────────────────────────────────────┴────────────────┤
│ 底部：执行事件 + HITL 流（打断 / 内联检测 / 反馈差异）     │
└─────────────────────────────────────────────────────────┘
```

---

## 10. 仓库结构（ASCII）

```text
SpecGraph_Gate_PRD/
├─ docs/                         设计 + 图解文档（本文件在此）
├─ spike/                        一次性可行性验证（hook + /goal）
├─ bridge/                       Hook Bridge + settings 片段（接真实 /goal）
└─ packages/
   ├─ shared/   @specgraph/shared   数据契约：类型 + 守卫 + 工具（单一事实源）
   ├─ server/   @specgraph/server   后端
   │   ├─ graph/engine.ts            事件→图→Patch + 经验写回
   │   ├─ adapters/                  goal / workflow / generic
   │   ├─ gate/                      gates · report · experience · judge
   │   ├─ checker.ts                 InlineChecker 接口（注入点）
   │   ├─ store.ts                   编排 · SSE 广播 · 重放重建
   │   ├─ db.ts                      node:sqlite 持久化
   │   └─ server.ts                  Fastify：REST + SSE
   └─ web/      @specgraph/web      React + Vite + React Flow 前端
```

---

## 11. 现状对照

| 模块 | 实现 | 备注 |
|---|---|---|
| 数据契约 / 图引擎 / 适配器 | ✅ | 56 单测 |
| 三类 Gate + 一致性报告 | ✅ | 确定性 L0/L1 |
| 内联 L2 判官 AnthropicJudge | ✅ | 需 `ANTHROPIC_API_KEY`，否则放行桩 |
| 经验写回 | ✅ | verify → verified + 摘要 |
| SQLite 持久化 + 重放 | ✅ | node:sqlite |
| 前端实时图 | ✅ 骨架 | 视觉需人工走查 |
| Hook Bridge + /goal live | ⏳ | 需真实 Claude Code 环境验证 |
| L3 对抗式复核 | ⬜ | 待接 |
