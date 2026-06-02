# SpecGraph Gate — 项目上下文

复杂多智能体任务的**执行可视化与一致性增强层**。观察 Claude Code（`/goal`、GlideCode teams、Workflow）把任务 fan-out 给多个子智能体的执行，画成任务图、做一致性校验，可中断场景提供 HITL。

## 北极星（不要偏离）

- **终极目标 = 一致性检查**；护城河在**图层（关联 Related + 父目标 Parent）**——「并行子任务接口对不对得上、合起来还撑不撑得住原始目的」。**单节点（Atomic）验证不是护城河**（Workflow JS 也能做）。
- **图形化人审 = 第二亮点**：让人在环路实时审查/纠偏。它和一致性是**同一张图的两张脸**。
- **增强层，不接管编排**：只观察 + 校验 + 出图。

## 锁定的设计决策（评审已通过，改动前先问）

1. **审查侧不设「持全图的 LLM 主智能体」**（否则窗口膨胀，违背"减上下文冗余"的初衷）。改为：
   - **确定性编排（纯代码，非 LLM）**：读图、切 **scoped 上下文**、派发、聚合。
   - **扁平 scoped 审查子智能体**，各看一小片：单节点（1 节点）/ 关联（节点+直接邻居）/ 父目标（父+子摘要）。
2. **判官 = `JudgeProvider` 抽象**（可换，**订阅优先**）：`SubagentProvider`(.claude/agents) / `ClaudeCliProvider`(claude -p) / `AnthropicProvider`(API)。单节点→subagent，关联/父目标→cli 或 api。
3. **经验沉淀 = 给执行主智能体的方法论**，两段式：① 处理原则与方法（原则 + 加了哪些关键词/约束）② 原因分析（来源/表现 + 结论）。**不是代码细节**。
4. **节点带 `provenance`**：`workflow_phase`/`teams_task`/`agent_call`（原始任务）vs `derived`（SpecGraph 派生）。前端按来源着色。**红线：不凭空捏造拆解，派生必标 `derived`。**
5. **智能体结构**：执行侧 = 1 主 + N 子（被观察）；审查侧 = 确定性编排 + scoped 子（无主）。**SpecGraph 产物只回流给执行主智能体**，不直接喂执行子。
6. **数据事实源 = 事件**；图/状态由重放重建。Gate 结论只标注节点，不直接改图（图改动只走事件→Patch）。

## 仓库结构

```
docs/      设计文档（事实源；改实现先看这里，改设计先更文档）
  PRD v0.4 · 架构与数据契约 · 前端选型 · MVP 执行计划 · 系统图解
spike/     一次性可行性验证（hook + /goal）
bridge/    Hook Bridge（Claude Code hooks → server）
packages/
  shared/  @specgraph/shared  数据契约（类型+守卫+工具，单一事实源）
  server/  @specgraph/server  图引擎/适配器/Gate/判官/经验/Fastify(REST+SSE)/node:sqlite
  web/     @specgraph/web      React + Vite + React Flow
```

## 技术栈

Node 22 + TypeScript（strict）· Fastify · **node:sqlite**（零依赖持久化）· `@anthropic-ai/sdk` · Vite + React 18 + `@xyflow/react` + Zustand。测试 Vitest。

## 常用命令

```bash
npm install
npm test                                  # 全部单测（当前 56 绿）
npm run build                             # 构建 shared 类型
npm run typecheck -w @specgraph/server
npm run start -w @specgraph/server        # 本地后端 :4737（SPECGRAPH_DB / SPECGRAPH_PORT / ANTHROPIC_API_KEY / SPECGRAPH_JUDGE_MODEL）
npm run dev -w @specgraph/web             # 前端 :5173（已代理 /api 到后端）
```

## 工作约定

- **TDD**：先写测试再实现，核心逻辑必测。
- **简洁优先（karpathy）**：最少代码解决问题，不加未要求的抽象；只改必须改的；删自己改动产生的孤儿代码。
- **文档—代码一致**：数据模型变 → 改架构 §4 + shared；API/SSE 变 → 架构 §9 + 前端报告；范围变 → PRD §12。**别让实现和文档悄悄分叉。**
- LLM 调用走可注入接口（provider/judge），测试用桩，不打真实 API；判官失败一律 **fail-open**（放行，不阻塞用户工作流）。
- 持久化可注入（不传 db = 纯内存），保证单测不碰文件系统。

## 当前进度 / 下一步

已落地（91 单测）：数据契约 / 图引擎 / 适配器 / 确定性 Gate / 报告 / 持久化。
**核心一致性层已完成并接线**：① JudgeProvider（**默认 claude -p 订阅**，可切 anthropic/none）② 审查编排（无持全图主）③ 三类 scoped 审查子（护城河）④ 经验两段式 ⑤ 节点 provenance。
**接线**：`store.review` + `POST /review` + `gate_completed` SSE + `providerChecker` 内联适配；前端「运行一致性审查」+ 节点审查结论展示。
**前端**：Linear 风格三栏（历史·并行 Run 总览轮询 + 命令管理 + 审查/经验详情）。
**已 runtime 验证**：真实 Claude `Agent` hook payload 驱动 `hook.mjs` → 建图（goal 适配器/provenance 正确）；ingest→review→verify smoke 通过。
**唯一剩项**：M4 交互式 `/goal` live（需真实会话，子智能体无法触发 slash 命令）+ HITL deny 在真实 claude -p 判官下端到端。
