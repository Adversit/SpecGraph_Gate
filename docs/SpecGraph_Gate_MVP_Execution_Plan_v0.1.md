# SpecGraph Gate — MVP 执行计划与开发约束

> 版本：v0.1
> 文档类型：执行计划 / 开发约束（编码前最后一份约束文档）
> 上游：PRD v0.4、前端技术选型报告、技术架构与数据契约 v0.1
> 作用：约束 MVP 怎么搭、按什么顺序搭、每步验收什么；并规定**代码与文档如何保持一致**。

---

## 1. 原则

1. **TDD**：每个模块先写测试再写实现，目标覆盖核心逻辑（不追求 100%）。
2. **简洁优先**（karpathy）：用最少代码解决问题，不加未要求的抽象 / 灵活性。
3. **风险隔离**：把唯一需要真实环境验证的部分（live hook + `/goal` + HITL）隔离在单独里程碑（M4/M5 live），其余全部可本地自测。
4. **文档即契约**：数据模型、API/SSE、hook 映射以文档为准；实现与文档不一致时，要么改实现、要么改文档，**不允许悄悄分叉**（同步规则见 §7）。

---

## 2. 仓库结构

在项目根（`SpecGraph_Gate_PRD/`）建立 npm workspace。`docs/` 与 `spike/` 保持为同级，不混入应用代码。

```text
SpecGraph_Gate_PRD/
├─ docs/                      # 现有文档
├─ spike/                     # 现有一次性验证代码
├─ package.json               # workspace 根（scripts、workspaces）
├─ tsconfig.base.json
├─ vitest.workspace.ts
└─ packages/
   ├─ shared/                 # @specgraph/shared —— 共享类型 + 运行时小工具（单一事实来源）
   ├─ server/                 # @specgraph/server —— Node+TS 后端
   │   └─ src/adapters/       #   Source Adapter（goal / workflow / generic）
   └─ web/                    # @specgraph/web —— React + Vite + React Flow 前端
```

依赖方向（单向）：`web → contract`，`server → contract`，`server/adapters → contract`。**contract 不依赖任何业务包。**

---

## 3. 技术栈与版本约束

| 层 | 选型 | 备注 |
|---|---|---|
| 语言 | TypeScript（strict: true） | 全仓统一 `tsconfig.base.json` |
| 运行/构建 | Node 22、`tsx`（开发跑）、`tsc`（contract 出类型） | Node 已装 v22.14 |
| 测试 | Vitest | 三个包共用 `vitest.workspace.ts` |
| 后端框架 | Fastify + `@fastify/cors` | 轻量；SSE 用原始 reply |
| 持久化 | **`node:sqlite`（内置，零依赖）** | 事件是事实源，可重放重建图。比 better-sqlite3 免原生编译 |
| LLM | `@anthropic-ai/sdk`（Claude API） | 仅 M5/M6 用；带 prompt caching |
| 前端 | Vite + React + `@xyflow/react`(React Flow) + Zustand + TanStack Query | 选型报告已定 |
| 前端样式 | Tailwind + shadcn/ui | M3 末接，先功能后皮肤 |
| 实时 | SSE（主），轮询（降级） | 选型报告 §8 |

> 约束：不引入计划外的重依赖；新增依赖须在本表登记并说明理由。

---

## 4. 里程碑与验收标准

> 每个里程碑独立可测、可交付。`I` = 我本地可测；`U` = 需你在真实 Claude Code 环境测。

| # | 里程碑 | 关键产出 | 验收标准 | 谁测 |
|---|---|---|---|---|
| **M0** | 脚手架 | workspace、tsconfig、vitest 跑通 | `npm install` 成功；`npm test` 能运行；`npm run build -w @specgraph/shared` 出 dts | I |
| **M1** | 数据契约包 | 架构 §4 全部类型 + 运行时工具（类型守卫、id/序列生成、空图工厂） | 类型编译通过；类型守卫与 id 生成有单测且全绿 | I |
| **M2** | 后端：观察 + 图引擎 + SSE | `/ingest`、SourceAdapter 接口 + GenericAdapter、GraphEngine（事件→节点/边/Patch + graphVersion）、SSE、REST 快照/节点详情 | 喂一段合成的「/goal 式」事件序列 → 图与 Patch 符合预期（集成测）；SSE 能推 Patch；graphVersion 单调 | I |
| **M3** | 前端：实时图 | Vite 应用消费快照 + SSE，用 React Flow 按状态渲染节点，节点详情面板 | 接 mock 事件源 → 节点实时出现、状态变色、点击看详情（手测 + 组件测） | I |
| **M4** | Hook Bridge + `/goal` 适配器（**live**） | 把 spike bridge 产品化接入真实 `/ingest`；GoalAdapter 把 Agent hook payload 归一化为 ExecutionEvent | 真实 `/goal` 跑一个多子任务任务 → 前端实时出图；验证架构 §11.1/.2/.4 | **U** |
| **M5** | HITL 内联 Gate | `/hitl/check` 跑内联一致性检测（Claude API），返回 deny+reason；GateEngine 内联部分 | LLM 打桩下 deny/allow 路径单测全绿；**live**：真实 `/goal` 中 deny 一次，主智能体收到反馈 | I + **U** |
| **M6** | 事后 Gate + 报告 | Atomic/Related/Parent Gate、一致性报告 | L0/L1 确定性规则单测；报告聚合测；L2 LLM 打桩测 | I |
| **M7** | 经验写回 | verified 节点生成 ExperienceSummary 并回写图 | 经验生成与绑定有单测；前端可见 | I |

**开发顺序理由**：contract（地基）→ server 观察（先让数据流起来）→ web（先看见）→ 接真实 hook（M4，唯一 live 风险点，隔离）→ HITL（M5）→ 事后 Gate（M6）→ 经验（M7）。

---

## 5. 测试策略

- **单元测试**（Vitest，每包）：contract 类型守卫 / id；GraphEngine 事件归约；Gate 确定性规则；adapter 归一化。
- **集成测试**（server）：合成事件序列 → 断言图快照 + Patch 序列 + graphVersion。
- **LLM 打桩**：M5/M6 的 Claude 调用走可注入的 `LlmClient` 接口，测试用 stub，不打真实 API。
- **手动 E2E**：M3 用 mock 事件源脚本；M4/M5 live 用 `spike/` 的方式接真实 `/goal`。
- 不写独立的大测试文档；验收标准即测试目标，来源 PRD §15 + 前端报告 §13。

---

## 6. 我能测 vs 需要你测

| 我本地能验证 | 需要你在真实 Claude Code 环境验证 |
|---|---|
| contract、GraphEngine、server 端点、Gate 规则（LLM 打桩）、web（mock 源） | live hook 是否触发（M4）、`/goal` 事件形态、HITL deny+反馈是否被主智能体采纳（M5 live）、子智能体内部事件可见性（架构 §11.4） |

凡是 `U` 项，我做完会给你**明确的运行步骤 + 判定标准**（沿用 spike 模式），由你跑、回报结果，我据结果更新文档。

---

## 7. 文档—代码一致性纪律（核心）

实现过程中一旦发生下列变化，**必须同步对应文档并升版本号**：

| 变化 | 要更新的文档 |
|---|---|
| 数据模型（类型）变动 | 架构 §4 + shared 包版本 |
| API / SSE 契约变动 | 架构 §9 + 前端报告 §8/§10 |
| hook 事件 / 映射与假设不符（M4 spike 后） | 架构 §6/§11 + spike `README` 结题 + 本文档 M4 |
| HITL 机制因实测调整（如退化为软反馈） | 架构 §3/§6.2/§4.6（PRD）+ 本文档 M5 |
| MVP 范围增减 | PRD §12 + 本文档 §4 |
| 某里程碑完成或验收结论 | 本文档 §8 进度表 + 相关验收点 |

提交粒度：每个里程碑（或其中一个可独立验收的子任务）一组提交，提交信息标注影响的文档。

---

## 8. 进度

| # | 状态 | 备注 |
|---|---|---|
| M0 | ✅ 完成 | workspace + tsconfig + Vitest；`npm test` / `npm run build` 跑通 |
| M1 | ✅ 完成 | `@specgraph/shared`：架构 §4 全部类型 + 守卫 + 工具；9 单测绿 |
| M2 | ✅ 完成 | GraphEngine + 3 个 Adapter + Store + Fastify(ingest/SSE/REST/hitl)；端到端冒烟通过 |
| M3 | ✅ 完成（Linear 风格重构） | `@specgraph/web`：三栏布局 + 历史·并行 Run 总览（轮询）+ 命令管理（演示注入 + hook 接入提示）+ SSE 实时图 + 状态/来源着色 + 审查结论展示 + HITL 控件；`vite build` 通过 |
| M4 | 🔶 半验证（hook 路径已通；交互式 /goal 待你） | `bridge/hook.mjs` + settings 片段。**已 runtime 验证**：用真实 Claude `Agent` hook payload 形状驱动 `hook.mjs` → `/hitl/check`（PreToolUse）建节点 + `/ingest`（PostToolUse）回写结果，goal 适配器/provenance 正确。**剩需你**：真实交互式 `/goal` 会话（子智能体无法触发 slash 命令）+ HITL deny 在真实 `claude -p` 判官下的端到端（架构 §11） |
| M5 | ✅ 完成（已接线 + 默认 claude -p） | 核心一致性层 + 接线：**JudgeProvider**（`makeJudgeProvider` + claude-cli/subagent/anthropic + `pickProvider`，**默认 claude -p 订阅**）+ **审查编排**（`reviewNode`/`runReview`/`planReview`）+ **三类 scoped 审查子** + **接线**（`store.review` + `POST /review` + `gate_completed` SSE + 前端展示）+ `providerChecker` 内联适配。详见架构 §7.1/7.2 |
| M6 | ✅ 完成 | 确定性 Atomic/Parent Gate + 一致性报告；11 单测绿。L3 对抗式复核待接 |
| M7 | ✅ 完成 | verify 动作：Gate 通过→节点 verified + 生成经验摘要回写绑定；`POST …/nodes/:id/verify` + 前端"验证(写回经验)"按钮；5 单测绿 |
| 持久化 | ✅ 完成 | `node:sqlite`（零依赖）：runs/events/experiences/layout；事件为事实源，重启**重放重建**图 + 经验 + 布局；可注入（不传 db 则纯内存）；3 单测绿 |

合计 **91 个单测全绿**，三个包类型检查干净，server 端到端 smoke 通过（ingest→runs→review→verify + 真实 hook payload 驱动 `hook.mjs` 建图）、SQLite 启动落盘正常。核心一致性层（JudgeProvider 默认 claude -p / 审查编排 / scoped 审查子 / 经验两段式 / provenance）已落地**并接线**。剩唯一硬项：**M4 交互式 `/goal` live**（需真实 Claude Code 会话，子智能体无法触发 slash 命令）。

> 本表随开发推进更新；这是「实现进度」的事实源。

---

## 9. 下一步（需求已评审锁定，按此开发）

> 终极目标 = **图层一致性（Related/Parent）**；图形化人审为第二亮点。以下是把这个核心落地的顺序。

1. ✅ **判官重构成 `JudgeProvider` 抽象**（订阅优先）：`makeJudgeProvider` + `subagentProvider`/`claudeCliProvider`/`anthropicProvider` + `pickProvider`。
2. ✅ **审查编排（确定性）**：`reviewNode`/`runReview`/`planReview` —— 读图、切 scoped、派发、聚合成 GateReport（只标注不改图）；无持全图主。
3. ✅ **三类 scoped 审查子智能体**：`assembleScope`/`renderPrompt` —— 单节点 / 关联（1 跳关系邻居）/ 父目标（父+直接子）。
4. ✅ **经验沉淀 schema 改版**：两段式「处理原则与方法 + 原因分析」。
5. ✅ **节点 `provenance` 字段** + 前端按来源着色。
6. ✅ **审查编排接线**：`store.review(runId)` 跑 `runReview` → 结论存 engine、发 `gate_completed` Patch、SSE 推前端；`POST /api/projects/:p/review` 触发，节点详情带 `gateReports`；前端「运行一致性审查」按钮 + 审查结论展示。内联判官默认 **claude -p（订阅）**。
7. ⏳ **M4 live 验证**（需你）：真实 `/goal` 跑通 hook + HITL；CLI/subagent provider 的真实 transport 验证。
8. M3 视觉走查 + 前端重构（命令/历史/并行管理，参考 design-md）。

> 已落地（86 单测）：数据契约 / 图引擎 / 适配器 / 确定性 Gate / 报告 / 持久化 / 前端骨架 + **核心一致性层（JudgeProvider / 审查编排 / scoped 审查子 / 经验两段式 / provenance）**。下一步重点是把审查编排**接进通路**并 live 验证。
