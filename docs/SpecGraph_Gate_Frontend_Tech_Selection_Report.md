# SpecGraph Gate 图形化界面技术选型报告

# 一、选型结论与理由

> 覆盖：报告目的、技术选型结论、选型理由、备选方案对比。

## 1. 报告目的

本报告用于说明 SpecGraph Gate 第一版 MVP 中“可拖拽图形化界面”的技术选型方案，重点回答以下问题：

1. 第一版图形化 Workflow Trace Graph 应该采用什么前端技术底座。
2. 该技术底座是否能够支持节点拖拽、节点状态高亮、节点动态新增和删除。
3. 前端图形化界面应如何与后端 Workflow Trace、Gate 结果和执行事件联动。
4. 作为非技术审查者，应当以什么颗粒度审查这份技术方案。

---

## 2. 技术选型结论

SpecGraph Gate 第一版 MVP 建议采用以下前端技术栈：

| 模块 | 推荐方案 | 说明 |
|---|---|---|
| 前端框架 | React + TypeScript | 适合快速构建复杂交互界面，类型约束较好 |
| 构建工具 | Vite | 启动快，配置轻，适合 MVP |
| 图形画布 | React Flow / XYFlow | 支持节点图、拖拽、连线、缩放、自定义节点和动态图更新 |
| 状态管理 | Zustand | 轻量，适合管理图状态、选中节点、筛选状态 |
| UI 组件 | shadcn/ui + Tailwind CSS | 快速实现左侧栏、右侧详情面板、弹窗、按钮、标签等 |
| 数据请求 | TanStack Query | 管理接口请求、缓存、轮询和状态同步 |
| 实时更新 | MVP 直接用 SSE 推送执行事件，轮询作降级回退，WebSocket 留给多人协作 | 实时 hook + HITL 需要更低延迟 |
| 自动布局 | MVP 简单布局，后续接入 Dagre / ELK | 先保证功能闭环，不追求复杂布局 |

总体结论：

> React Flow / XYFlow 可以支撑 SpecGraph Gate 第一版图形化界面的核心需求，包括节点拖拽、状态高亮、未完成节点虚化、节点动态新增、节点动态删除或废弃、边关系更新、节点详情联动和图结构保存。

---

## 3. 为什么第一版选择 React Flow / XYFlow

### 3.1 与产品形态匹配

SpecGraph Gate 的核心界面是 Workflow Trace Graph，本质上是一个节点图界面。图中包含：

- Root Intent Node
- Phase Node
- Atomic Task Node
- Evidence Node
- Gate Report Node
- Experience Node

这些对象天然适合用节点图表达。

React Flow 本身就是面向节点图、流程图、交互式图编辑器的 React 画布库，能够直接承载 SpecGraph Gate 的主要图形化需求。

### 3.2 支持自定义节点

SpecGraph Gate 的节点不是普通流程图节点，而是状态密集型节点。一个 Atomic Task Node 可能需要展示：

- 节点名称
- 节点类型
- 所属 Phase
- 执行状态
- Gate 结论
- 风险等级
- Evidence 数量
- 是否缺少测试证据
- 是否需要返工
- 是否需要重新检查

React Flow 支持用自定义 React 组件渲染节点，因此可以为不同节点类型设计不同 UI。

### 3.3 支持节点状态驱动样式

用户提出的“已完成的部分点亮、未完成的部分虚化”可以通过节点状态字段实现。

建议状态包括：

```ts
type NodeStatus =
  | 'pending'
  | 'running'
  | 'completed'
  | 'verified'
  | 'needs_rework'
  | 'needs_recheck'
  | 'blocked'
  | 'skipped'
  | 'deprecated'
```

视觉规则建议如下：

| 状态 | 含义 | 视觉表现 |
|---|---|---|
| pending | 待执行 | 灰色、低强调、透明度较低 |
| running | 执行中 | 蓝色边框、轻微动画或运行中标识 |
| completed | 已完成但未验证 | 黄色或中性色高亮 |
| verified | 已验证通过 | 绿色标记、check badge |
| needs_rework | 需要返工 | 红色边框、warning badge |
| needs_recheck | 需要重新检查 | 橙色或紫色提示 |
| blocked | 阻塞 | 红色强提示 |
| skipped | 跳过 | 灰色虚线或低强调 |
| deprecated | 已废弃 | 低透明度、废弃角标 |

这说明 React Flow 能够支持：

1. 已完成节点点亮。
2. 未完成节点虚化。
3. 已验证节点用颜色标记。
4. 阻塞节点用风险颜色标记。
5. 执行中节点显示动态状态。

#### 另一维度：按 provenance（来源）着色

节点除状态外还带 `provenance`，需在视觉上区分「Claude Code 给的原始任务」与「SpecGraph 派生的更细节点」（如用边框/底纹做第二维度，避免和状态色冲突）：

| provenance | 含义 | 视觉建议 |
|---|---|---|
| `workflow_phase` / `teams_task` / `agent_call` | Claude Code 原始任务 | 实线边框（"真跑过"） |
| `derived` | SpecGraph 派生的更细节点 | 虚线边框 + 角标（"我们推断的"） |

> 红线：派生节点必须可一眼识别，不能让人误以为是真实跑过的任务。

### 3.4 支持节点动态新增和更新

SpecGraph Gate 的图不是静态图，而是会随着 Workflow 执行不断变化。

典型变化包括：

| 事件 | 图上的变化 |
|---|---|
| 捕获到新的 Subagent Prompt | 新增 Atomic Task Node |
| Subagent 开始执行 | 节点状态变为 running |
| Subagent 返回结果 | 节点状态变为 completed |
| 导入测试日志 | 新增 Evidence 或更新 Evidence 数量 |
| Gate 检查通过 | 节点状态变为 verified |
| Gate 检查失败 | 节点状态变为 needs_rework |
| 发现接口冲突 | 新增 conflicts_with 边 |
| 节点被拆分 | 原节点 deprecated，新增多个子节点 |
| 节点被废弃 | 标记为 deprecated 或 hidden |

React Flow 的核心数据结构是 `nodes` 和 `edges`。只要前端状态更新，就可以动态改变图结构。

---

## 4. 不选择其他方案作为 MVP 底座的原因

### 4.1 AntV X6

AntV X6 的图编辑能力更强，适合复杂 DAG、血缘图、企业级流程图、ER 图等场景。

但对于 SpecGraph Gate 第一版来说，React Flow 更轻、更适合快速实现 MVP。AntV X6 可以作为后续复杂图谱增强方案，而不是第一版首选。

### 4.2 Rete.js

Rete.js 更偏可视化编程和图执行引擎，适合“用户画一个图，然后图本身可以执行”的系统。

SpecGraph Gate 第一版的核心不是让用户画图执行，而是把 AI Coding Workflow 的执行轨迹可视化和审查化。因此 Rete.js 不适合作为第一版底座，但可以借鉴其节点输入输出端口设计。

### 4.3 n8n / Node-RED / Dify / Langflow / Flowise

这些项目适合作为交互设计参考，而不适合作为第一版底层依赖。

可借鉴内容包括：

- n8n：节点执行详情、输入输出、错误日志。
- Node-RED：左侧节点列表、中间画布、右侧配置的低代码布局。
- Dify / Langflow / Flowise：AI Workflow 节点配置、Prompt 面板、运行结果展示。

---

# 二、界面与交互设计

> 覆盖：页面布局、图状态管理、动态增删节点、实时更新方案。

## 5. 前端页面布局

> **实现现状（MVP）**：已落地 Linear 风格暗色三栏 + 顶栏 + 底栏布局。左侧栏含**历史 · 并行 Run 总览**（每 3s 轮询 `/runs`，卡片显示状态点/节点数/已验证/已审查，多 Run 并行可视）与**命令管理**（「注入演示 Run」本地自测 + 真实命令的 hook 接入提示）；顶栏含「运行一致性审查」「强制打断」；右侧详情面板含**审查结论（gateReports）**与两段式经验。设计令牌取自 `design-md/linear.app`（near-black 分层 + 紫罗兰强调 + 极细白边）。下文为原始选型建议，保留为设计依据。

Workflow Graph 页面建议采用四区布局：

```text
┌─────────────────────────────────────────────────────────┐
│ Top Bar：项目名 / Root Intent / 运行状态 / 导出报告       │
├───────────────┬────────────────────────┬────────────────┤
│ 左侧节点树     │ 中间 React Flow 画布     │ 右侧节点详情     │
│ Phase 列表     │ Workflow Trace Graph     │ Prompt / Result │
│ 状态筛选       │ 节点 / 边 / MiniMap       │ Diff / Test     │
│ 风险筛选       │ 状态高亮 / 折叠展开       │ Gate Report     │
├───────────────┴────────────────────────┴────────────────┤
│ Bottom Panel：执行日志摘要 / Gate Findings / 异常提醒     │
└─────────────────────────────────────────────────────────┘
```

### 5.1 左侧节点树

功能：

1. 展示 Root Intent、Phase、Atomic Node 层级。
2. 支持 Phase 折叠和展开。
3. 支持按状态筛选节点。
4. 支持按风险筛选节点。
5. 点击节点后在画布中定位。

### 5.2 中间图画布

功能：

1. 展示 Workflow Trace Graph。
2. 支持节点拖拽。
3. 支持画布缩放和平移。
4. 支持 MiniMap。
5. 支持节点状态颜色。
6. 支持异常节点高亮。
7. 支持上下游关系高亮。
8. 支持动态新增和更新节点。
9. 显示当前 Run Mode（可中断 / 不可中断）。
10. 可中断场景提供强制打断入口。
11. 显示内联一致性检测状态（检测中 / 放行 / 发现差异）。
12. 主智能体改动后高亮同步变更的节点。

### 5.3 右侧节点详情面板

功能：

1. 展示节点基本信息。
2. 展示来源 Prompt。
3. 展示 Node Contract。
4. 展示 Scope Boundary。
5. 展示 Subagent Result。
6. 展示 Changed Files。
7. 展示 Git Diff。
8. 展示 Test Logs。
9. 展示 Gate Findings。
10. 展示 Experience Summary。

### 5.4 底部执行摘要面板

功能：

1. 展示最近执行事件。
2. 展示最近新增节点。
3. 展示最近 Gate 结果。
4. 展示需要返工的节点。
5. 展示阻塞和冲突提示。
6. 展示 HITL 事件（强制打断 / 内联检测 / 反馈主智能体）。
7. 展示最近一次内联检测的差异点与建议改动。

---

## 6. 图状态管理方案

### 6.1 核心原则

React Flow 只负责图形渲染和画布交互，不应该成为业务状态的唯一来源。

建议采用以下状态流：

```text
后端 Graph State
        ↓
Graph API / Event Stream
        ↓
前端 Graph Store
        ↓
React Flow nodes / edges
        ↓
Canvas Rendering
```

也就是说：

- 后端负责保存真实图结构。
- 前端 Graph Store 负责管理当前页面状态。
- React Flow 负责把状态渲染成图。

### 6.2 Graph Snapshot

用于页面初始化或状态恢复。

```ts
type GraphSnapshot = {
  projectId: string
  graphId: string
  graphVersion: number
  rootIntentId: string
  nodes: SpecGraphNode[]
  edges: SpecGraphEdge[]
  layout: GraphLayout
  generatedAt: string
}
```

### 6.3 Graph Patch

用于执行过程中的增量更新。

```ts
type GraphPatch =
  | { type: 'node_added'; node: SpecGraphNode; eventId: string }
  | { type: 'node_updated'; nodeId: string; changes: Partial<SpecGraphNode>; eventId: string }
  | { type: 'node_deprecated'; nodeId: string; reason: string; eventId: string }
  | { type: 'edge_added'; edge: SpecGraphEdge; eventId: string }
  | { type: 'edge_removed'; edgeId: string; eventId: string }
  | { type: 'gate_completed'; nodeId: string; gateReportId: string; verdict: GateVerdict; eventId: string }
  | { type: 'evidence_added'; nodeId: string; evidenceId: string; eventId: string }
```

### 6.4 为什么需要 Patch

不建议每次都全量刷新整张图，因为这会带来几个问题：

1. 打断用户正在查看的位置。
2. 丢失当前选中节点。
3. 图结构较大时性能变差。
4. 用户看不清楚“刚刚发生了什么变化”。

Graph Patch 可以只更新变化部分，更适合运行态图谱。

---

## 7. 动态新增和删除节点设计

### 7.1 动态新增节点

触发场景：

1. 捕获到新的 Subagent Prompt。
2. 用户手动拆分节点。
3. Gate 建议补充任务。
4. Parent Goal Gate 发现遗漏任务。

前端表现：

1. 新节点出现在所属 Phase 下。
2. 新节点短暂高亮。
3. 左侧节点树同步更新。
4. 底部执行摘要显示新增事件。

### 7.2 节点删除策略

SpecGraph Gate 强调可追踪性，因此第一版不建议默认物理删除节点。

建议优先采用：

1. `deprecated`：节点已废弃，但保留在图中，低透明度显示。
2. `hidden`：节点暂时隐藏，但后端仍保留。
3. `replaced_by`：节点被其他节点替代，保留替代关系。

推荐逻辑：

```text
pending / completed / verified
        ↓
deprecated
        ↓
hidden
```

物理删除只用于草稿节点或用户明确清理的场景。

### 7.3 节点拆分

节点拆分时，不建议直接删除原节点。

建议处理方式：

```text
atomic_001 deprecated
  ↓ replaced_by
atomic_001_1
atomic_001_2
atomic_001_3
```

这样可以保留审查链路。

---

## 8. 实时更新方案

### 8.1 MVP：SSE（主方案）

由于产品采用实时 hook 观察、且可中断场景需要环路内 HITL，第一版直接用 SSE 由后端向前端单向推送执行事件，保证进度和检测反馈的低延迟。

接口示例：

```http
GET /api/projects/:projectId/graph                    # 初始快照
GET /api/projects/:projectId/events/stream            # SSE 事件流
```

事件类型包括：

- node_added
- node_updated
- node_deprecated
- edge_added
- edge_removed
- gate_started
- gate_completed
- evidence_added
- report_updated
- run_interrupted          # 人工强制打断
- inline_check_started     # 内联一致性检测开始
- inline_check_result      # 检测结论（一致 / 发现差异）
- feedback_sent            # 已向主智能体反馈差异点

建议策略：

1. 页面打开后先拉取 snapshot，再订阅 SSE 增量。
2. 用户正在拖拽节点时，不强制重排，仅局部更新并高亮变更。
3. 若 graphVersion 不连续，回退为重新拉取完整 snapshot。
4. 仅推送 / 应用 patch，不每次全量重建整张图。

### 8.2 降级回退：轮询

对暂不支持 SSE 推送的来源或环境，回退为轮询 `GET /api/projects/:projectId/events?after=eventId`，每 2–5 秒拉取一次增量。实现简单、调试成本低，但实时性较弱，仅作兜底。

### 8.3 V2：WebSocket

WebSocket 留给后续多人协作、实时评论、多人同时确认 Gate 等双向场景。MVP 不需要。

---

# 三、MVP 范围、接口与风险

> 覆盖：MVP 功能边界、前后端接口建议、风险与应对。

## 9. MVP 功能边界

### 9.1 MVP 必须实现

1. 使用 React Flow 展示 Workflow Trace Graph。
2. 支持 Root Intent、Phase、Atomic Task 三类节点。
3. 支持节点状态颜色区分。
4. 支持已完成节点点亮、未完成节点虚化。
5. 支持节点点击后打开右侧详情面板。
6. 支持节点拖拽。
7. 支持画布缩放和平移。
8. 支持 MiniMap 和 Controls。
9. 支持从后端 snapshot 初始化图。
10. 支持通过 patch 动态新增节点。
11. 支持通过 patch 更新节点状态。
12. 支持通过 patch 新增边。
13. 支持节点 deprecated，而不是默认物理删除。
14. 支持 Phase 折叠和展开。
15. 支持基础图状态保存。
16. 通过 SSE 订阅并增量应用执行事件。
17. 显示 Run Mode，并在可中断场景提供强制打断入口。
18. 显示内联一致性检测状态，并展示差异点与反馈。

### 9.2 MVP 暂不实现

1. 多人协同编辑。
2. 复杂自动布局动画。
3. 自由创建任意节点类型。
4. 完整 Undo / Redo。
5. 大规模图性能优化。
6. WebSocket 实时协作。
7. 图上直接编辑所有业务字段。
8. 复杂边路由。
9. 白板能力。
10. 用户自定义节点模板市场。

---

## 10. 前后端接口建议

### 10.1 获取图快照

```http
GET /api/projects/:projectId/graph
```

返回：

```json
{
  "projectId": "proj_001",
  "graphId": "graph_001",
  "graphVersion": 12,
  "nodes": [],
  "edges": [],
  "layout": {}
}
```

### 10.2 获取增量事件

```http
GET /api/projects/:projectId/graph-events?after=event_123
```

返回：

```json
{
  "events": [
    {
      "eventId": "event_124",
      "type": "node_updated",
      "nodeId": "atomic_001",
      "changes": {
        "status": "verified"
      }
    }
  ]
}
```

### 10.3 保存节点位置

```http
PATCH /api/projects/:projectId/graph-layout
```

请求：

```json
{
  "positions": {
    "atomic_001": { "x": 420, "y": 240 },
    "atomic_002": { "x": 700, "y": 240 }
  }
}
```

### 10.4 获取节点详情

```http
GET /api/projects/:projectId/nodes/:nodeId
```

返回：

```json
{
  "nodeId": "atomic_001",
  "prompt": "...",
  "contract": {},
  "result": "...",
  "changedFiles": [],
  "diff": "...",
  "testLogs": [],
  "gateReports": [],
  "experienceSummary": "..."
}
```

---

## 11. 风险与应对

### 11.1 图结构变大后可读性下降

应对方式：

1. Phase 默认折叠。
2. Evidence 默认不展开为节点。
3. 支持状态筛选。
4. 支持只看异常节点。
5. 支持点击节点后高亮上下游。

### 11.2 自动布局打断用户操作

应对方式：

1. 用户手动拖拽后锁定位置。
2. 新增节点只做局部布局。
3. 不在用户查看详情时强制重排全图。

### 11.3 节点频繁变化导致界面闪烁

应对方式：

1. 使用 Graph Patch 增量更新。
2. 节点新增时短暂高亮。
3. 状态更新只更新对应节点。
4. 不全量重建 React Flow 组件。

### 11.4 删除节点破坏可追踪性

应对方式：

1. 默认 deprecated。
2. 保留 replaced_by 关系。
3. 物理删除仅用于草稿清理。
4. Gate 报告中保留历史节点引用。

### 11.5 过度图编辑导致偏离产品核心

应对方式：

1. MVP 只做审查型图谱，不做通用图编辑器。
2. 节点主要由 Workflow Trace 生成。
3. 用户只做必要修正，不鼓励自由画图替代真实执行轨迹。

---

# 四、人工审查指南

> 覆盖：审查颗粒度建议、人工审查清单、审查结论建议。

## 12. 人工审查颗粒度建议

### 12.1 你不需要审查到代码实现细节

作为产品设计者和需求审查者，你不需要审查以下内容：

1. React Flow 的具体 API 怎么写。
2. Zustand store 怎么实现。
3. TypeScript 类型怎么组织。
4. 组件 props 怎么传。
5. 具体 CSS class 怎么写。
6. Graph Patch 在代码里怎么 apply。
7. 前端目录结构是否完全符合某种工程规范。
8. 轮询代码如何封装。
9. MiniMap 组件如何引入。
10. 节点拖拽事件如何绑定。

这些属于工程实现细节，可以交给开发者或 AI Coding Agent 处理。

### 12.2 但不能只关注“功能名”

你不能只看：

- 支持节点拖拽。
- 支持节点高亮。
- 支持节点新增。
- 支持节点详情。
- 支持 Gate 展示。

只看功能名是不够的，因为这些功能可能“名义上实现了”，但不一定服务 SpecGraph Gate 的核心目标。

你真正要审查的是：

> 这个功能是否支撑“AI Workflow 执行过程可观察、可定位、可复核”。

因此，你需要审查到“功能行为”和“验收效果”的颗粒度。

### 12.3 推荐审查颗粒度：功能行为级

你应该重点审查以下问题。

#### 12.3.1 节点状态是否表达清楚

你需要确认：

1. pending、running、completed、verified、needs_rework、blocked 是否能被用户一眼区分。
2. 已完成节点是否足够醒目。
3. 未完成节点是否不会误导用户。
4. 需返工和阻塞节点是否足够突出。
5. 状态颜色是否和产品语义一致。

你不需要关心颜色是用 CSS 变量、Tailwind class 还是组件样式实现的。

#### 12.3.2 图是否真的帮助用户理解执行进度

你需要确认：

1. 用户能否看出当前 Workflow 运行到哪一步。
2. 用户能否看出哪些 Phase 已完成。
3. 用户能否看出哪些 Atomic Node 还没完成。
4. 用户能否看出哪些节点失败或需要返工。
5. 用户能否看出节点之间的依赖关系。

如果图只是“有节点、有连线”，但不能回答这些问题，那就没有达到产品目标。

#### 12.3.3 节点动态新增是否符合真实 Workflow

你需要确认：

1. 新捕获到 Subagent Prompt 后，是否会新增 Atomic Node。
2. 新节点是否归属到正确 Phase。
3. 新节点是否能显示来源 Prompt。
4. 新节点是否有初始状态。
5. 新节点是否不会打乱用户当前正在查看的区域。

你不需要关心前端是通过 `setNodes` 还是其他方式新增节点。

#### 12.3.4 节点删除是否保留审查链

你需要确认：

1. 被废弃节点是否默认保留痕迹。
2. 节点拆分后，原节点和新节点之间是否有替代关系。
3. 用户是否能知道某个节点为什么被废弃。
4. Gate 报告是否不会引用一个已经完全消失的节点。
5. 物理删除是否只发生在明确清理草稿时。

这对 SpecGraph Gate 很重要，因为它强调可追踪，而不是单纯画图。

#### 12.3.5 节点详情是否支撑审查

你需要确认右侧详情面板是否至少能回答：

1. 这个节点来自哪个 Prompt。
2. 这个节点要完成什么目标。
3. 这个节点的验收标准是什么。
4. 它实际输出了什么。
5. 它改了哪些文件。
6. 有没有测试证据。
7. Gate 为什么通过或不通过。
8. 如果需要返工，原因是什么。

如果节点详情不能回答这些问题，那么图只是展示层，不具备审查价值。

#### 12.3.6 Gate 结果是否和图联动

你需要确认：

1. Gate 运行中，节点是否显示检查中。
2. Gate 通过后，节点是否进入 verified。
3. Gate 不通过后，节点是否进入 needs_rework 或 blocked。
4. Related Node Gate 发现冲突后，相关节点是否被高亮。
5. Parent Goal Gate 失败后，父级 Phase 是否不能显示为 verified。

这部分决定了图是否真正服务一致性检查。

#### 12.3.7 图状态是否不会误导用户

你需要确认：

1. completed 和 verified 是否区分清楚。
2. completed 不应被用户误解为“已经验证通过”。
3. 失败测试的节点不能显示为 verified。
4. 缺少证据的节点不能显示为 verified。
5. 下游依赖未验证时，下游节点不能自动 verified。

这是产品语义层面的问题，不是技术细节。

---

## 13. 人工审查清单

你可以用以下清单审查技术方案或 Demo。

### 13.1 功能闭环审查

| 问题 | 是否通过 |
|---|---|
| 是否能创建一个 Workflow Trace Graph？ |  |
| 是否能展示 Root Intent、Phase、Atomic Node？ |  |
| 是否能看出节点执行状态？ |  |
| 是否能动态新增节点？ |  |
| 是否能动态更新节点状态？ |  |
| 是否能点击节点查看详情？ |  |
| 是否能展示 Prompt、Result、Diff、Test Evidence、Gate Report？ |  |
| 是否能生成一致性检查结果？ |  |
| 是否能把 Gate 结果反映到图上？ |  |
| 可中断场景下能否强制打断执行？ |  |
| 内联检测发现差异后，能否反馈主智能体并同步更新图？ |  |
| 是否清晰区分可中断 / 不可中断场景（不可中断不暴露打断入口）？ |  |

### 13.2 产品语义审查

| 问题 | 是否通过 |
|---|---|
| 用户是否能看出 Workflow 运行到了哪一步？ |  |
| 用户是否能看出哪些任务已完成但未验证？ |  |
| 用户是否能看出哪些任务已验证通过？ |  |
| 用户是否能看出哪些任务需要返工？ |  |
| 用户是否能看出哪些节点存在依赖或冲突？ |  |
| 图是否降低了理解 Workflow 的成本？ |  |
| 图是否帮助发现任务遗漏、证据缺失或父目标未达成？ |  |

### 13.3 MVP 边界审查

| 问题 | 是否通过 |
|---|---|
| 是否避免做成通用白板工具？ |  |
| 是否避免一开始做复杂多人协作？ |  |
| 是否避免过度追求复杂自动布局？ |  |
| 是否保留节点可追踪性，而不是随意删除？ |  |
| 是否优先实现审查闭环，而不是图编辑炫技？ |  |

### 13.4 验收标准审查

第一版 Demo 至少应该满足：

1. 导入一份模拟 Workflow Trace 后，能生成图。
2. 图中至少有 Root Intent、Phase、Atomic Node 三类节点。
3. 不同状态节点有明显视觉区分。
4. 已完成节点可以点亮，未完成节点可以虚化。
5. 新增 Subagent Prompt 后，图上能新增节点。
6. Subagent Result 导入后，节点状态能更新。
7. Gate 通过或失败后，节点状态能变化。
8. 点击节点能看到 Prompt、Result、Evidence 和 Gate Report。
9. 节点被拆分或废弃时，历史关系不丢失。
10. 用户能通过图判断当前 Workflow 的执行进度和风险点。

---

## 14. 审查结论建议

作为人类审查者，你的审查颗粒度应控制在：

> 产品行为级 + 验收效果级。

不需要深入 React Flow API、前端状态管理代码、组件实现细节。

但需要重点把关：

1. 功能是否真的服务 SpecGraph Gate 的核心目标。
2. 图形界面是否真的提升执行过程可观察性。
3. 节点详情是否支撑一致性审查。
4. 动态更新是否符合真实 AI Workflow 过程。
5. 节点状态是否不会误导用户。
6. MVP 是否保持克制，没有做成通用流程图工具。

最简单的判断标准是：

> 你不需要知道它是怎么实现的，但你需要能判断“用户看到这个界面后，是否能更清楚地知道 AI Workflow 做了什么、做到哪一步、哪里有问题、为什么需要返工”。

如果能回答这些问题，这份技术方案的审查颗粒度就是合适的。
